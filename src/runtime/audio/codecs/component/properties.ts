import type { ToolboxHost } from "../../toolbox/host";
import { owned } from "../../toolbox/values";
import {
  LINEAR_PCM,
  readDescription,
  streamDescription,
  tag,
  u32,
} from "../../files/audio-file-format";
import type { StreamFormat } from "../../files/audio-file-format";
import packetFormats from "../../format/packet-formats.json";
import { pcmLayout } from "../../converter/format";
import names from "./codec-names.json";
import type { CodecStream } from "./stream";

/** AudioCodec.h. */
export const CodecStatus = {
  UnknownProperty: tag("who?"),
  BadPropertySize: tag("!siz"),
  IllegalOperation: tag("nope"),
  UnsupportedFormat: tag("!dat"),
  State: tag("!stt"),
  BufferSpace: tag("!buf"),
} as const;
const SAMPLE_BITS = { Short: 16, Float: 32 } as const;
const BITS_PER_BYTE = 8;
/** Packed signed integers and packed floats, in the byte order of the device. */
const PcmFlags = { Signed: 12, Float: 9, Planar: 32 } as const;
const PRIME_INFO_BYTES = 8;
export const DEFAULT_INPUT_BYTES = 32768;
/** The largest packet of these formats: 6144 bits for each of 8 channels. */
const MAX_PACKET_BYTES = 6144;

/** What is known of a codec instance; `stream` exists while it is initialized. */
export interface CodecState {
  readonly format: number;
  input: Uint8Array | undefined;
  output: Uint8Array | undefined;
  cookie: Uint8Array | undefined;
  inputBytes: number;
  stream: CodecStream | undefined;
}
export interface CodecProperty {
  read(): Uint8Array | Promise<Uint8Array>;
  write?(bytes: Uint8Array): number;
  /** Objects are only made for a caller that takes them, so their size is known before. */
  readonly size?: number;
}

const blank: StreamFormat = {
  format: 0,
  rate: 0,
  flags: 0,
  packetBytes: 0,
  packetFrames: 0,
  frameBytes: 0,
  channels: 0,
  bits: 0,
};
function pcm(bits: number, flags: number, { rate, channels }: StreamFormat): StreamFormat {
  const frameBytes = (bits / BITS_PER_BYTE) * (flags & PcmFlags.Planar ? 1 : channels);
  return {
    ...{ format: LINEAR_PCM, rate, flags, channels, bits, frameBytes },
    packetBytes: frameBytes,
    packetFrames: 1,
  };
}
/** The PCM that a decoder gives out for `input`, best first. */
export const outputFormats = (input: StreamFormat): StreamFormat[] => [
  pcm(SAMPLE_BITS.Short, PcmFlags.Signed, input),
  pcm(SAMPLE_BITS.Float, PcmFlags.Float, input),
];
const list = (formats: readonly StreamFormat[]): Uint8Array =>
  Uint8Array.from(formats.flatMap((format) => [...streamDescription(format)]));

/** A format of the codec, with what follows from its ID filled in. */
export function completedInput(state: CodecState, bytes: Uint8Array | undefined): StreamFormat {
  const given = bytes ? readDescription(bytes) : { ...blank, format: state.format },
    packet = packetFormats.find(({ id }) => tag(id) === state.format);
  return {
    ...given,
    packetFrames: given.packetFrames || (packet?.frames ?? 0),
    packetBytes: given.packetBytes || (packet?.bytes ?? 0) * given.channels,
  };
}

/** Takes a stream description while the codec is not initialized. */
function formatProperty(
  state: CodecState,
  side: "input" | "output",
  accepts: (bytes: Uint8Array) => boolean,
): CodecProperty {
  const { input } = state,
    fallback =
      side === "input"
        ? completedInput(state, input)
        : (outputFormats(completedInput(state, input))[0] ?? blank);
  return {
    read: () => state[side] ?? streamDescription(fallback),
    write: (bytes) => {
      if (state.stream) return CodecStatus.IllegalOperation;
      if (bytes.length !== streamDescription(blank).length) return CodecStatus.BadPropertySize;
      if (!accepts(bytes)) return CodecStatus.UnsupportedFormat;
      state[side] = bytes.slice();
      return 0;
    },
  };
}
const constant = (bytes: Uint8Array): CodecProperty => ({ read: () => bytes });

/** The property `id` of a codec, or undefined when it has no such property. */
export function codecProperty(
  host: ToolboxHost,
  state: CodecState,
  id: number,
): CodecProperty | undefined {
  const input = completedInput(state, state.input),
    fixed = packetFormats.some(({ id: name, bytes }) => tag(name) === state.format && bytes > 0);
  const text = (value: string): CodecProperty => ({
    size: Uint32Array.BYTES_PER_ELEMENT,
    read: async () => u32(await owned.string(host, value)),
  });
  const name = names.formats.find(({ id: format }) => tag(format) === state.format)?.name ?? "";
  const properties: Record<string, () => CodecProperty> = {
    "ifm#": () => constant(list([completedInput(state, undefined)])),
    "ofm#": () =>
      constant(list(outputFormats(blank).map((format) => ({ ...format, channels: 0 })))),
    if4o: () => constant(list([completedInput(state, undefined)])),
    of4i: () => constant(list(outputFormats(input))),
    ifmt: () =>
      formatProperty(state, "input", (bytes) => readDescription(bytes).format === state.format),
    ofmt: () => formatProperty(state, "output", (bytes) => pcmLayout(bytes) !== undefined),
    pakf: () => constant(u32(state.stream?.decoder.packetFrames ?? input.packetFrames)),
    pakb: () => constant(u32(input.packetBytes || MAX_PACKET_BYTES)),
    "vpk?": () => constant(u32(Number(!fixed))),
    "dpk?": () => constant(u32(1)),
    lmrc: () => constant(u32(0)),
    mnip: () => constant(u32(1)),
    mnop: () => constant(u32(1)),
    init: () => constant(u32(Number(!!state.stream))),
    ubuf: () => constant(u32(state.stream?.inputBytes ?? 0)),
    tbuf: () => ({
      read: () => u32(state.inputBytes),
      write: (bytes) => {
        if (state.stream) return CodecStatus.IllegalOperation;
        if (bytes.length !== Uint32Array.BYTES_PER_ELEMENT) return CodecStatus.BadPropertySize;
        const wanted = new DataView(bytes.slice().buffer).getUint32(0, true);
        state.inputBytes = Math.max(MAX_PACKET_BYTES, wanted);
        return 0;
      },
    }),
    kuki: () => ({
      read: () => state.cookie ?? new Uint8Array(),
      write: (bytes) => {
        if (state.stream) return CodecStatus.IllegalOperation;
        state.cookie = bytes.slice();
        return 0;
      },
    }),
    prim: () => constant(new Uint8Array(PRIME_INFO_BYTES)),
    lnam: () => text(`${names.maker} ${name}`),
    lmak: () => text(names.maker),
    lfor: () => text(name),
  };
  return Object.entries(properties).find(([key]) => tag(key) === id)?.[1]();
}
