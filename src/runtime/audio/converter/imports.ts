import type { GuestMemory } from "../../memory/guest-memory";
import { read32, write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../../ios/objc/host";
import type { GuestCall, GuestHeap } from "../guest-host";
import type { AudioFileImport } from "../files/types";
import { MPEG_FORMATS } from "../codecs/mpeg-decoder";
import { FORMAT_BYTES, queueFormat } from "../queue/audio-queue-format";
import { BufferList, readBufferList } from "./buffer-list";
import type { BufferEntry } from "./buffer-list";
import { Converter } from "./converter";
import { buffersFrames, inputPull, scratchBytes } from "./input-pull";
import { ConverterStatus, encodeFrames, pcmLayout } from "./format";
import type { PcmLayout } from "./format";
import { PacketInput } from "./packet-input";
import { PropertyId, WORD_BYTES, propertyValue, propertyWritable, setProperty } from "./properties";
import { supportedMix } from "./stream";

const MEMORY_ERROR = -108;
const Argument = { Id: 1, Size: 2, Data: 3 } as const;
const Fill = { Converter: 0, Proc: 1, UserData: 2, Packets: 3, Output: 4 } as const;
const Complex = { Converter: 0, Frames: 1, Input: 2, Output: 3 } as const;
const Plain = { Converter: 0, InputSize: 1, Input: 2, OutputSize: 3, Output: 4 } as const;
const Create = { Source: 0, Destination: 1, Output: 2, SpecificOutput: 4 } as const;

/** AudioConverter to linear PCM: decoding, sample format, channel count and sample-rate conversion. */
class AudioConverters {
  readonly #converters = new Map<number, Converter>();
  #next = 0;
  constructor(
    private readonly cpu: GuestMemory,
    private readonly heap: GuestHeap,
    private readonly guest: GuestCall,
  ) {}

  create(source: number, destination: number, output: number): number | Promise<number> {
    if (!source || !destination || !output) return ConverterStatus.Param;
    write32(this.cpu, output, 0);
    const description = this.cpu.read(source, FORMAT_BYTES),
      { id, rate, channels } = queueFormat(description),
      target = pcmLayout(this.cpu.read(destination, FORMAT_BYTES));
    if (!target || !supportedMix(channels, target.channels))
      return ConverterStatus.FormatNotSupported;
    if (!MPEG_FORMATS.includes(id)) return this.#add(pcmLayout(description), target, output);
    if (!(rate > 0)) return ConverterStatus.FormatNotSupported;
    return PacketInput.open(description).then((input) => this.#add(input, target, output));
  }
  #add(input: PcmLayout | PacketInput | null | undefined, target: PcmLayout, output: number) {
    if (!input) return ConverterStatus.FormatNotSupported;
    this.#converters.set(++this.#next, new Converter(input, target));
    write32(this.cpu, output, this.#next);
    return 0;
  }
  dispose(ref: number): number {
    this.#converters.get(ref)?.close();
    return this.#converters.delete(ref) ? 0 : ConverterStatus.Param;
  }
  reset(ref: number): number {
    const converter = this.#converters.get(ref);
    if (!converter) return ConverterStatus.Param;
    converter.reset();
    return 0;
  }

  propertyInfo(args: GuestArguments): number {
    const converter = this.#converters.get(args(0)),
      id = args(Argument.Id);
    if (!converter) return ConverterStatus.Param;
    const value = propertyValue(converter, id, 0);
    if (!value) return ConverterStatus.PropertyNotSupported;
    if (args(Argument.Size)) write32(this.cpu, args(Argument.Size), value.length);
    if (args(Argument.Data))
      this.cpu.write(args(Argument.Data), Uint8Array.of(Number(propertyWritable(converter, id))));
    return 0;
  }
  property(args: GuestArguments): number {
    const converter = this.#converters.get(args(0)),
      id = args(Argument.Id),
      size = args(Argument.Size),
      output = args(Argument.Data);
    if (!converter || !size || !output) return ConverterStatus.Param;
    const capacity = read32(this.cpu, size),
      sized =
        id === PropertyId.CalculateInputBufferSize || id === PropertyId.CalculateOutputBufferSize;
    const requested = sized && capacity >= WORD_BYTES ? read32(this.cpu, output) : 0;
    const value = propertyValue(converter, id, requested);
    if (!value) return ConverterStatus.PropertyNotSupported;
    if (capacity < value.length) return ConverterStatus.BadPropertySize;
    this.cpu.write(output, value);
    write32(this.cpu, size, value.length);
    return 0;
  }
  setProperty(args: GuestArguments): number {
    const converter = this.#converters.get(args(0)),
      data = args(Argument.Data);
    if (!converter || !data) return ConverterStatus.Param;
    const id = args(Argument.Id);
    if (!propertyWritable(converter, id)) return ConverterStatus.PropertyNotSupported;
    return setProperty(converter, id, this.cpu.read(data, args(Argument.Size)));
  }

  convertBuffer(args: GuestArguments): number {
    const converter = this.#converters.get(args(Plain.Converter)),
      input = args(Plain.Input),
      sizePointer = args(Plain.OutputSize),
      output = args(Plain.Output);
    if (!converter || !input || !sizePointer || !output) return ConverterStatus.Param;
    const { input: from, output: to } = converter,
      inputSize = args(Plain.InputSize);
    if (
      from instanceof PacketInput ||
      converter.changesRate ||
      (from.planar && from.channels > 1) ||
      (to.planar && to.channels > 1)
    )
      return ConverterStatus.OperationNotSupported;
    if (inputSize % from.frameBytes) return ConverterStatus.InvalidInputSize;
    const frames = inputSize / from.frameBytes;
    if (read32(this.cpu, sizePointer) < frames * to.frameBytes)
      return ConverterStatus.InvalidOutputSize;
    const [bytes] = converter.convertFrames(from, [this.cpu.read(input, inputSize)], frames);
    if (bytes) this.cpu.write(output, bytes);
    write32(this.cpu, sizePointer, frames * to.frameBytes);
    return 0;
  }

  convertComplexBuffer(args: GuestArguments): number {
    const converter = this.#converters.get(args(Complex.Converter)),
      frames = args(Complex.Frames),
      inputList = args(Complex.Input),
      outputList = args(Complex.Output);
    if (!converter || !inputList || !outputList) return ConverterStatus.Param;
    const { input: from, output: to } = converter;
    if (from instanceof PacketInput || converter.changesRate)
      return ConverterStatus.OperationNotSupported;
    const source = readBufferList(this.cpu, inputList, from.buffers),
      target = readBufferList(this.cpu, outputList, to.buffers);
    if (!source || !target) return ConverterStatus.Param;
    if (buffersFrames(source, from.frameBytes) < frames) return ConverterStatus.InvalidInputSize;
    if (buffersFrames(target, to.frameBytes) < frames) return ConverterStatus.InvalidOutputSize;
    this.#store(
      target,
      converter.convertFrames(
        from,
        source.map(({ data }) => this.cpu.read(data, frames * from.frameBytes)),
        frames,
      ),
    );
    return 0;
  }

  async fill(args: GuestArguments): Promise<number> {
    const ref = args(Fill.Converter),
      converter = this.#converters.get(ref),
      userData = args(Fill.UserData),
      proc = args(Fill.Proc),
      packets = args(Fill.Packets),
      outputList = args(Fill.Output);
    if (!converter || !proc || !packets || !outputList) return ConverterStatus.Param;
    const target = readBufferList(this.cpu, outputList, converter.output.buffers);
    if (!target) return ConverterStatus.Param;
    const limit = Math.min(
      read32(this.cpu, packets),
      buffersFrames(target, converter.output.frameBytes),
    );
    write32(this.cpu, packets, 0);
    const { input } = converter,
      scratch = this.heap.zero(scratchBytes(input));
    if (!scratch) return MEMORY_ERROR;
    try {
      const call = { converter: ref, proc, userData, scratch },
        result = await converter.fill(limit, inputPull(this.cpu, this.guest, call, input));
      this.#store(target, encodeFrames(converter.output, result.samples));
      write32(this.cpu, packets, result.frames);
      return result.status;
    } finally {
      this.heap.free(scratch);
    }
  }

  #store(target: readonly BufferEntry[], bytes: readonly Uint8Array[]): void {
    for (const [index, entry] of target.entries()) {
      const chunk = bytes[index] ?? new Uint8Array();
      this.cpu.write(entry.data, chunk);
      write32(this.cpu, entry.entry + BufferList.ByteSize, chunk.length);
    }
  }
}

export function audioConverters(
  cpu: GuestMemory,
  heap: GuestHeap,
  guest: GuestCall,
): Record<string, AudioFileImport> {
  const converters = new AudioConverters(cpu, heap, guest);
  return {
    _AudioConverterNew: (a) =>
      converters.create(a(Create.Source), a(Create.Destination), a(Create.Output)),
    _AudioConverterNewSpecific: (a) =>
      converters.create(a(Create.Source), a(Create.Destination), a(Create.SpecificOutput)),
    _AudioConverterDispose: (a) => converters.dispose(a(0)),
    _AudioConverterReset: (a) => converters.reset(a(0)),
    _AudioConverterGetPropertyInfo: (a) => converters.propertyInfo(a),
    _AudioConverterGetProperty: (a) => converters.property(a),
    _AudioConverterSetProperty: (a) => converters.setProperty(a),
    _AudioConverterConvertBuffer: (a) => converters.convertBuffer(a),
    _AudioConverterConvertComplexBuffer: (a) => converters.convertComplexBuffer(a),
    _AudioConverterFillComplexBuffer: (a) => converters.fill(a),
  };
}
