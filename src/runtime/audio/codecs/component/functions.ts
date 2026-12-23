import { read32, write32 } from "../../../memory/guest-memory";
import type { GuestMemory } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../../ios/objc/host";
import { pcmLayout } from "../../converter/format";
import { ASBD_BYTES, streamDescription } from "../../files/audio-file-format";
import type { ToolboxFunction, ToolboxFunctions, ToolboxHost } from "../../toolbox/host";
import { AudioStatus } from "../../units/audio-state";
import {
  codecProperty,
  CodecStatus,
  completedInput,
  DEFAULT_INPUT_BYTES,
  outputFormats,
} from "./properties";
import type { CodecState } from "./properties";
import { CodecStream, openDecoder } from "./stream";
import { transferFunctions, type RunStream } from "./transfer";

const Info = { Id: 1, Size: 2, Writable: 3 } as const;
const Get = { Id: 1, Size: 2, Data: 3 } as const;
const Initialize = { Input: 1, Output: 2, Cookie: 3, CookieBytes: 4 } as const;

type Run = (state: CodecState, args: GuestArguments) => number | Promise<number>;

async function initialize(
  cpu: GuestMemory,
  state: CodecState,
  args: GuestArguments,
): Promise<number> {
  if (state.stream) return CodecStatus.State;
  const [from, to, cookieAt, cookieBytes] = [
    args(Initialize.Input),
    args(Initialize.Output),
    args(Initialize.Cookie),
    args(Initialize.CookieBytes),
  ];
  const input = from ? cpu.read(from, ASBD_BYTES).slice() : state.input;
  if (!input) return CodecStatus.UnsupportedFormat;
  const format = completedInput(state, input),
    [standard] = outputFormats(format),
    output = to
      ? cpu.read(to, ASBD_BYTES).slice()
      : (state.output ?? (standard && streamDescription(standard))),
    layout = output && pcmLayout(output),
    cookie = cookieAt && cookieBytes ? cpu.read(cookieAt, cookieBytes).slice() : state.cookie;
  if (
    format.format !== state.format ||
    !(format.channels > 0) ||
    layout?.rate !== format.rate ||
    layout.channels !== format.channels
  )
    return CodecStatus.UnsupportedFormat;
  const { rate, channels } = format,
    decoder = await openDecoder({ id: state.format, rate, channels }, cookie);
  if (!decoder) return CodecStatus.UnsupportedFormat;
  state.stream = new CodecStream(decoder, input, layout, cookie);
  state.input = input;
  state.output = output;
  state.cookie = cookie;
  return 0;
}

/** The functions of AudioCodec.h over the decoders of this runtime. */
export function codecFunctions(host: ToolboxHost): ToolboxFunctions {
  const { cpu, codecs } = host.runtime,
    states = new WeakMap<object, CodecState>();
  const onCodec =
    (run: Run): ToolboxFunction =>
    (args) => {
      const codec = codecs.get(args(0));
      if (!codec) return AudioStatus.Parameter;
      const state = states.get(codec) ?? {
        ...{ format: codec.format, inputBytes: DEFAULT_INPUT_BYTES },
        ...{ input: undefined, output: undefined, cookie: undefined, stream: undefined },
      };
      states.set(codec, state);
      const status = run(state, args);
      codec.decoder = state.stream;
      if (typeof status === "number") return status;
      return status.then((result) => {
        codec.decoder = state.stream;
        return result;
      });
    };
  const onStream = (run: RunStream): ToolboxFunction =>
    onCodec((state, args) => (state.stream ? run(state.stream, args, state) : CodecStatus.State));

  return {
    _AudioCodecGetPropertyInfo: onCodec(async (state, args) => {
      const property = codecProperty(host, state, args(Info.Id)),
        [size, writable] = [args(Info.Size), args(Info.Writable)];
      if (!property) return CodecStatus.UnknownProperty;
      if (writable) cpu.write(writable, Uint8Array.of(Number(!!property.write && !state.stream)));
      if (size) write32(cpu, size, property.size ?? (await property.read()).length);
      return 0;
    }),
    _AudioCodecGetProperty: onCodec(async (state, args) => {
      const property = codecProperty(host, state, args(Get.Id)),
        [size, data] = [args(Get.Size), args(Get.Data)];
      if (!property) return CodecStatus.UnknownProperty;
      if (!size || !data) return AudioStatus.Parameter;
      const room = read32(cpu, size);
      if (room < (property.size ?? 0)) return CodecStatus.BadPropertySize;
      const value = await property.read();
      if (room < value.length) return CodecStatus.BadPropertySize;
      cpu.write(data, value);
      write32(cpu, size, value.length);
      return 0;
    }),
    _AudioCodecSetProperty: onCodec((state, args) => {
      const property = codecProperty(host, state, args(Get.Id));
      if (!property) return CodecStatus.UnknownProperty;
      if (!property.write) return CodecStatus.IllegalOperation;
      return property.write(cpu.read(args(Get.Data), args(Get.Size)));
    }),
    _AudioCodecInitialize: onCodec((state, args) => initialize(cpu, state, args)),
    _AudioCodecUninitialize: onCodec((state) => {
      state.stream?.close();
      state.stream = undefined;
      return 0;
    }),
    _AudioCodecReset: onStream((stream) => {
      stream.reset();
      return 0;
    }),
    ...transferFunctions(cpu, onStream),
  };
}
