import type { GuestMemory } from "../../memory/guest-memory";
import { read32, write32 } from "../../memory/guest-memory";
import { streamView } from "./audio-stream";
import type { OutputFormat } from "./audio-stream";

const Work = { Flags: 0, Timestamp: 8, List: 72, Buffers: 76 } as const;
const Buffer = { Channels: 0, Length: 4, Data: 8, Bytes: 12 } as const;
const Stamp = { Host: 8, Flags: 56 } as const;
/** kAudioTimeStampSampleTimeValid and kAudioTimeStampHostTimeValid. */
const STAMP_FLAGS = 3;
const NANOSECONDS_PER_MILLISECOND = 1e6;
const DATA_ALIGNMENT = 8;
/** kAudioUnitRenderAction_OutputIsSilence. */
export const SILENCE_FLAG = 16;

const bufferCount = (format: OutputFormat): number => (format.planar ? format.channels : 1);
const dataOffset = (format: OutputFormat): number =>
  Math.ceil((Work.Buffers + bufferCount(format) * Buffer.Bytes) / DATA_ALIGNMENT) * DATA_ALIGNMENT;

/** Reads the samples of an AudioBufferList into `target`; returns the frames every channel had. */
export function readBufferList(
  cpu: GuestMemory,
  list: number,
  format: OutputFormat,
  frames: number,
  target: readonly Float32Array[],
  offset = 0,
): number {
  const { channels, frameBytes, width, planar } = format,
    buffers = bufferCount(format);
  if (read32(cpu, list) < buffers) return 0;
  let complete = frames;
  for (let index = 0; index < buffers; index++) {
    const buffer = list + (Work.Buffers - Work.List) + index * Buffer.Bytes,
      data = read32(cpu, buffer + Buffer.Data);
    const count = data
      ? Math.min(frames, Math.floor(read32(cpu, buffer + Buffer.Length) / frameBytes))
      : 0;
    complete = Math.min(complete, count);
    const input = count ? streamView(cpu.read(data, count * frameBytes)) : null;
    const last = planar ? index + 1 : channels;
    for (let channel = planar ? index : 0; channel < last; channel++) {
      const out = target[channel],
        start = planar ? 0 : channel * width;
      if (!out) continue;
      for (let frame = 0; input && frame < count; frame++)
        out[offset + frame] = format.sample(input, start + frame * frameBytes);
      out.fill(0, offset + count, offset + frames);
    }
  }
  return complete;
}

/** The guest memory one render call hands to a callback: flags, time stamp, buffer list and samples. */
export class RenderBlock {
  readonly #head: Uint8Array;
  readonly #view: DataView;
  readonly #pcm: Uint8Array;
  readonly #samples: DataView;
  readonly #silence: Uint8Array;

  constructor(
    readonly address: number,
    readonly format: OutputFormat,
    readonly capacity: number,
  ) {
    this.#head = new Uint8Array(dataOffset(format));
    this.#view = streamView(this.#head);
    this.#view.setUint32(Work.Timestamp + Stamp.Flags, STAMP_FLAGS, true);
    this.#view.setUint32(Work.List, bufferCount(format), true);
    this.#pcm = new Uint8Array(this.#channelBytes(capacity) * bufferCount(format));
    this.#samples = streamView(this.#pcm);
    this.#silence = new Uint8Array(this.#pcm.length);
    const quiet = streamView(this.#silence);
    if (!format.float && !format.signed)
      for (let index = 0; index < quiet.byteLength; index += format.width)
        format.store(quiet, index, 0);
  }

  static bytes(format: OutputFormat, frames: number): number {
    return dataOffset(format) + frames * format.frameBytes * bufferCount(format);
  }
  get flags(): number {
    return this.address + Work.Flags;
  }
  get stamp(): number {
    return this.address + Work.Timestamp;
  }
  get list(): number {
    return this.address + Work.List;
  }
  #channelBytes(frames: number): number {
    return frames * this.format.frameBytes;
  }

  /** Writes a silent buffer list of `frames` frames for the sample time `samples`. */
  prepare(cpu: GuestMemory, frames: number, samples: number): void {
    const buffers = bufferCount(this.format),
      length = this.#channelBytes(frames),
      data = this.address + this.#head.length;
    const view = this.#view;
    view.setFloat64(Work.Timestamp, samples, true);
    view.setBigUint64(
      Work.Timestamp + Stamp.Host,
      BigInt(Math.floor(performance.now() * NANOSECONDS_PER_MILLISECOND)),
      true,
    );
    for (let index = 0; index < buffers; index++) {
      const at = Work.Buffers + index * Buffer.Bytes;
      view.setUint32(at + Buffer.Channels, this.format.planar ? 1 : this.format.channels, true);
      view.setUint32(at + Buffer.Length, length, true);
      view.setUint32(at + Buffer.Data, data + index * length, true);
    }
    cpu.write(this.address, this.#head);
    cpu.write(data, this.#silence.subarray(0, length * buffers));
  }

  /** Points the buffers of `list` that have no memory of their own at this block's. */
  lend(cpu: GuestMemory, list: number, frames: number): void {
    const buffers = Math.min(bufferCount(this.format), read32(cpu, list)),
      length = this.#channelBytes(frames);
    for (let index = 0; index < buffers; index++) {
      const buffer = list + (Work.Buffers - Work.List) + index * Buffer.Bytes;
      if (read32(cpu, buffer + Buffer.Data)) continue;
      write32(cpu, buffer + Buffer.Length, length);
      write32(cpu, buffer + Buffer.Data, this.address + this.#head.length + index * length);
    }
  }

  /** Stores `source` in the buffer list `list`, whose buffers must hold `frames` frames. */
  store(
    cpu: GuestMemory,
    list: number,
    source: readonly Float32Array[],
    offset: number,
    frames: number,
  ): boolean {
    const { channels, frameBytes, width, planar } = this.format,
      buffers = bufferCount(this.format),
      length = this.#channelBytes(frames);
    if (read32(cpu, list) < buffers) return false;
    for (let index = 0; index < buffers; index++) {
      const buffer = list + (Work.Buffers - Work.List) + index * Buffer.Bytes,
        data = read32(cpu, buffer + Buffer.Data);
      if (!data || read32(cpu, buffer + Buffer.Length) < length) return false;
      const last = planar ? index + 1 : channels;
      for (let channel = planar ? index : 0; channel < last; channel++) {
        const input = source[channel],
          start = planar ? 0 : channel * width;
        for (let frame = 0; frame < frames; frame++)
          this.format.store(
            this.#samples,
            start + frame * frameBytes,
            input?.[offset + frame] ?? 0,
          );
      }
      cpu.write(data, this.#pcm.subarray(0, length));
    }
    return true;
  }
}
