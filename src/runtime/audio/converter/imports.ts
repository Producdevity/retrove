import type { GuestMemory } from "../../memory/guest-memory";
import { read32, write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../../ios/objc/host";
import type { GuestCall, GuestHeap } from "../guest-host";
import type { AudioFileImport } from "../files/types";
import { FORMAT_BYTES } from "../queue/audio-queue-format";
import { BufferList, listBytes, readBufferList, writeEmptyList } from "./buffer-list";
import type { BufferEntry } from "./buffer-list";
import { Converter } from "./converter";
import type { PulledInput } from "./converter";
import { ConverterStatus, decodeFrames, encodeFrames, pcmLayout } from "./format";
import type { PcmLayout } from "./format";
import { PropertyId, WORD_BYTES, propertyValue, propertyWritable, setProperty } from "./properties";
import { supportedMix } from "./stream";

const MEMORY_ERROR = -108;
const Argument = { Id: 1, Size: 2, Data: 3 } as const;
const Fill = { Converter: 0, Proc: 1, UserData: 2, Packets: 3, Output: 4 } as const;
const Complex = { Converter: 0, Frames: 1, Input: 2, Output: 3 } as const;
const Plain = { Converter: 0, InputSize: 1, Input: 2, OutputSize: 3, Output: 4 } as const;
const Create = { Source: 0, Destination: 1, Output: 2, SpecificOutput: 4 } as const;
const SCRATCH_HEADER_BYTES = 4;

function status(value: number | bigint): number {
  return Number(value) | 0;
}

function buffersFrames(entries: readonly BufferEntry[], frameBytes: number): number {
  return Math.min(...entries.map(({ size }) => Math.floor(size / frameBytes)));
}

/** AudioConverter for linear PCM: sample format, channel count and sample-rate conversion. */
class AudioConverters {
  readonly #converters = new Map<number, Converter>();
  #next = 0;
  constructor(
    private readonly cpu: GuestMemory,
    private readonly heap: GuestHeap,
    private readonly guest: GuestCall,
  ) {}

  create(source: number, destination: number, output: number): number {
    if (!source || !destination || !output) return ConverterStatus.Param;
    write32(this.cpu, output, 0);
    const input = pcmLayout(this.cpu.read(source, FORMAT_BYTES)),
      target = pcmLayout(this.cpu.read(destination, FORMAT_BYTES));
    if (!input || !target || !supportedMix(input.channels, target.channels))
      return ConverterStatus.FormatNotSupported;
    this.#converters.set(++this.#next, new Converter(input, target));
    write32(this.cpu, output, this.#next);
    return 0;
  }
  dispose(ref: number): number {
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
      this.cpu.write(args(Argument.Data), Uint8Array.of(Number(propertyWritable(id))));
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
    if (!propertyWritable(id)) return ConverterStatus.PropertyNotSupported;
    if (args(Argument.Size) !== WORD_BYTES) return ConverterStatus.BadPropertySize;
    setProperty(converter, id, this.cpu.read(data, WORD_BYTES));
    return 0;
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
      converter.changesRate ||
      (from.planar && from.channels > 1) ||
      (to.planar && to.channels > 1)
    )
      return ConverterStatus.OperationNotSupported;
    if (inputSize % from.frameBytes) return ConverterStatus.InvalidInputSize;
    const frames = inputSize / from.frameBytes;
    if (read32(this.cpu, sizePointer) < frames * to.frameBytes)
      return ConverterStatus.InvalidOutputSize;
    const [bytes] = converter.convertFrames([this.cpu.read(input, inputSize)], frames);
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
    if (converter.changesRate) return ConverterStatus.OperationNotSupported;
    const { input: from, output: to } = converter,
      source = readBufferList(this.cpu, inputList, from.buffers),
      target = readBufferList(this.cpu, outputList, to.buffers);
    if (!source || !target) return ConverterStatus.Param;
    if (buffersFrames(source, from.frameBytes) < frames) return ConverterStatus.InvalidInputSize;
    if (buffersFrames(target, to.frameBytes) < frames) return ConverterStatus.InvalidOutputSize;
    this.#store(
      target,
      converter.convertFrames(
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
      scratch = this.heap.zero(SCRATCH_HEADER_BYTES + listBytes(input.buffers));
    if (!scratch) return MEMORY_ERROR;
    try {
      const result = await converter.fill(limit, (frames) =>
        this.#pull(ref, proc, userData, input, scratch, frames),
      );
      this.#store(target, encodeFrames(converter.output, result.samples));
      write32(this.cpu, packets, result.frames);
      return result.status;
    } finally {
      this.heap.free(scratch);
    }
  }

  async #pull(
    ref: number,
    proc: number,
    userData: number,
    layout: PcmLayout,
    scratch: number,
    frames: number,
  ): Promise<PulledInput> {
    const list = scratch + SCRATCH_HEADER_BYTES;
    write32(this.cpu, scratch, frames);
    writeEmptyList(this.cpu, list, layout.buffers, layout.bufferChannels);
    const result = status(await this.guest(proc, [ref, scratch, list, 0, userData]));
    if (result) return { status: result, samples: new Float64Array() };
    const entries = readBufferList(this.cpu, list, layout.buffers),
      delivered = read32(this.cpu, scratch);
    if (!delivered || !entries) return { status: 0, samples: new Float64Array() };
    const count = Math.min(delivered, buffersFrames(entries, layout.frameBytes));
    const samples = decodeFrames(
      layout,
      entries.map(({ data }) => this.cpu.read(data, count * layout.frameBytes)),
      count,
    );
    return { status: 0, samples };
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
