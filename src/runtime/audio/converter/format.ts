import { tag } from "../files/audio-file-format";
import { LINEAR_PCM, queueFormat } from "../queue/audio-queue-format";

export const ConverterStatus = {
  Param: -50,
  FormatNotSupported: tag("fmt?"),
  OperationNotSupported: tag("op??"),
  PropertyNotSupported: tag("prop"),
  InvalidInputSize: tag("insz"),
  InvalidOutputSize: tag("otsz"),
  BadPropertySize: tag("!siz"),
  RequiresPacketDescriptions: tag("!pkd"),
} as const;

const Flag = { Float: 1, BigEndian: 2, Signed: 4, Packed: 8, NonInterleaved: 32 } as const;
const KNOWN_FLAGS = Flag.Float | Flag.Signed | Flag.Packed | Flag.NonInterleaved;
const BINARY = 2;
const BITS_PER_BYTE = 8;
const MAX_CHANNELS = 8;
const FLOAT_BITS = 32;
const Bits = { Byte: 8, Short: 16, Triple: 24, Word: 32 } as const;
const SIGNED_BITS: readonly number[] = [Bits.Byte, Bits.Short, Bits.Triple, Bits.Word];
const THREE_BYTE_SIGN = 0x800000;
const THREE_BYTE_RANGE = 0x1000000;
const BYTE_MASK = 0xff;
const Byte = { Second: 1, Third: 2 } as const;
const SHIFT = { Byte: 8, Short: 16 } as const;

/** A linear PCM stream description restricted to what the converter can read and write. */
export interface PcmLayout {
  readonly description: Uint8Array;
  readonly rate: number;
  readonly channels: number;
  readonly bits: number;
  readonly float: boolean;
  readonly planar: boolean;
  /** Bytes in one sample of one channel. */
  readonly sampleBytes: number;
  /** Bytes in one frame of one buffer. */
  readonly frameBytes: number;
  /** Buffers an audio buffer list holds for this layout. */
  readonly buffers: number;
  /** Channels inside each buffer. */
  readonly bufferChannels: number;
}

/** Parses a little-endian packed linear PCM description, or returns undefined. */
export function pcmLayout(description: Uint8Array): PcmLayout | undefined {
  const format = queueFormat(description),
    { flags, bits, channels } = format,
    float = (flags & Flag.Float) !== 0,
    planar = (flags & Flag.NonInterleaved) !== 0,
    sampleBytes = bits / BITS_PER_BYTE,
    bufferChannels = planar ? 1 : channels;
  if (
    format.id !== LINEAR_PCM ||
    flags & ~KNOWN_FLAGS ||
    !(format.rate > 0) ||
    !Number.isFinite(format.rate) ||
    channels < 1 ||
    channels > MAX_CHANNELS ||
    format.packetFrames !== 1 ||
    (float ? bits !== FLOAT_BITS || flags & Flag.Signed : !(flags & Flag.Signed)) ||
    (!float && !SIGNED_BITS.includes(bits)) ||
    format.frameBytes !== sampleBytes * bufferChannels ||
    format.packetBytes !== format.frameBytes
  )
    return undefined;
  return {
    description: description.slice(),
    rate: format.rate,
    channels,
    bits,
    float,
    planar,
    sampleBytes,
    frameBytes: format.frameBytes,
    buffers: planar ? channels : 1,
    bufferChannels,
  };
}

function readSample(layout: PcmLayout, view: DataView, at: number): number {
  const scale = BINARY ** (layout.bits - 1);
  if (layout.float) {
    const value = view.getFloat32(at, true);
    return Number.isFinite(value) ? value : 0;
  }
  switch (layout.bits) {
    case Bits.Byte:
      return view.getInt8(at) / scale;
    case Bits.Short:
      return view.getInt16(at, true) / scale;
    case Bits.Triple: {
      const raw =
        view.getUint8(at) |
        (view.getUint8(at + Byte.Second) << SHIFT.Byte) |
        (view.getUint8(at + Byte.Third) << SHIFT.Short);
      return (raw >= THREE_BYTE_SIGN ? raw - THREE_BYTE_RANGE : raw) / scale;
    }
    default:
      return view.getInt32(at, true) / scale;
  }
}

function writeSample(layout: PcmLayout, view: DataView, at: number, value: number): void {
  if (layout.float) return view.setFloat32(at, value, true);
  const scale = BINARY ** (layout.bits - 1),
    integer = Math.round(Math.max(-scale, Math.min(scale - 1, value * scale)));
  switch (layout.bits) {
    case Bits.Byte:
      return view.setInt8(at, integer);
    case Bits.Short:
      return view.setInt16(at, integer, true);
    case Bits.Triple:
      view.setUint8(at, integer & BYTE_MASK);
      view.setUint8(at + Byte.Second, (integer >> SHIFT.Byte) & BYTE_MASK);
      return view.setUint8(at + Byte.Third, (integer >> SHIFT.Short) & BYTE_MASK);
    default:
      return view.setInt32(at, integer, true);
  }
}

/** Decodes `frames` frames of an audio buffer list's buffers into interleaved samples in -1..1. */
export function decodeFrames(
  layout: PcmLayout,
  buffers: readonly Uint8Array[],
  frames: number,
): Float64Array {
  const { channels, bufferChannels, sampleBytes } = layout,
    samples = new Float64Array(frames * channels);
  for (const [index, buffer] of buffers.entries()) {
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    for (let frame = 0; frame < frames; frame++)
      for (let channel = 0; channel < bufferChannels; channel++)
        samples[frame * channels + index * bufferChannels + channel] = readSample(
          layout,
          view,
          (frame * bufferChannels + channel) * sampleBytes,
        );
  }
  return samples;
}

/** Encodes interleaved samples into one byte array per buffer of the layout. */
export function encodeFrames(layout: PcmLayout, samples: Float64Array): Uint8Array[] {
  const { channels, bufferChannels, sampleBytes, frameBytes } = layout,
    frames = samples.length / channels;
  return Array.from({ length: layout.buffers }, (_, index) => {
    const bytes = new Uint8Array(frames * frameBytes),
      view = new DataView(bytes.buffer);
    for (let frame = 0; frame < frames; frame++)
      for (let channel = 0; channel < bufferChannels; channel++)
        writeSample(
          layout,
          view,
          (frame * bufferChannels + channel) * sampleBytes,
          samples[frame * channels + index * bufferChannels + channel] ?? 0,
        );
    return bytes;
  });
}
