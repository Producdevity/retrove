import { tag } from "../files/audio-file-format";
import { readSample } from "../queue/audio-queue-format";
import type { SampleKind } from "../queue/audio-queue-format";

export const RIOC = tag("rioc");
export const LPCM = tag("lpcm");
const DEFAULT_RATE = 44100;
const DEFAULT_CHANNELS = 2;
const DEFAULT_FRAME_BYTES = 4;
const BINARY = 2;
export const STREAM_BYTES = 40;
const FIELDS_AT = 8;
const FIELD_BYTES = 4;
const MIN_RATE = 8000;
const MAX_RATE = 192000;
const MAX_CHANNELS = 8;
const BITS_PER_BYTE = 8;
const Bits = { Byte: 8, Short: 16, Word: 32 } as const;
const SAMPLE_BITS: readonly number[] = [Bits.Byte, Bits.Short, Bits.Word];
const Flag = { Float: 1, BigEndian: 2, Signed: 4, Packed: 8, NonInterleaved: 32 } as const;
/** kLinearPCMFormatFlagsSampleFractionShift and its mask: the fraction bits of fixed-point samples. */
const Fraction = { Shift: 7, Mask: 0x1f80 } as const;
const FLAG_MASK =
  Flag.Float | Flag.BigEndian | Flag.Signed | Flag.Packed | Flag.NonInterleaved | Fraction.Mask;
/** AudioUnitSampleType on iOS 7 is a signed 8.24 fixed-point number. */
const UNIT_FRACTION_BITS = 24;
const Field = {
  Format: 8,
  Flags: 12,
  PacketBytes: 16,
  PacketFrames: 20,
  FrameBytes: 24,
  Channels: 28,
  Bits: 32,
} as const;
const DEFAULT_FIELDS = [
  LPCM,
  Flag.Signed | Flag.Packed,
  DEFAULT_FRAME_BYTES,
  1,
  DEFAULT_FRAME_BYTES,
  DEFAULT_CHANNELS,
  Bits.Short,
  0,
];

/** kAudioFormatFlagsAudioUnitCanonical, stereo: what mixers use until the app sets a format. */
const CANONICAL_UNIT_FIELDS = [
  LPCM,
  Flag.Signed | Flag.Packed | Flag.NonInterleaved | (UNIT_FRACTION_BITS << Fraction.Shift),
  FIELD_BYTES,
  1,
  FIELD_BYTES,
  DEFAULT_CHANNELS,
  Bits.Word,
  0,
];

export interface OutputFormat {
  rate: number;
  /** Whether each channel has a buffer of its own; frameBytes then counts one channel. */
  planar: boolean;
  frameBytes: number;
  channels: number;
  bits: number;
  float: boolean;
  signed: boolean;
  little: boolean;
  width: number;
  sample(data: DataView, offset: number): number;
  /** Stores a sample, limited to what the format can hold. */
  store(data: DataView, offset: number, value: number): void;
}

export function streamView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function streamBytes(fields: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(STREAM_BYTES),
    view = streamView(bytes);
  view.setFloat64(0, DEFAULT_RATE, true);
  for (const [index, value] of fields.entries())
    view.setUint32(FIELDS_AT + index * FIELD_BYTES, value, true);
  return bytes;
}
export const defaultStream = (): Uint8Array => streamBytes(DEFAULT_FIELDS);
export const canonicalUnitStream = (): Uint8Array => streamBytes(CANONICAL_UNIT_FIELDS);

/** The description `raw` with another sample rate. */
export function streamAtRate(raw: Uint8Array, rate: number): Uint8Array {
  const bytes = raw.slice();
  streamView(bytes).setFloat64(0, rate, true);
  return bytes;
}

function sampleKind(bits: number, float: boolean, signed: boolean): SampleKind {
  if (float) return "Float32";
  if (bits === Bits.Byte) return signed ? "Int8" : "Uint8";
  if (bits === Bits.Short) return signed ? "Int16" : "Uint16";
  return "Int32";
}
type SampleStore = (data: DataView, offset: number, value: number) => void;
function sampleStore(bits: number, float: boolean, little: boolean): SampleStore {
  if (float) return (data, offset, value) => data.setFloat32(offset, value, little);
  if (bits === Bits.Byte) return (data, offset, value) => data.setInt8(offset, value);
  if (bits === Bits.Short) return (data, offset, value) => data.setInt16(offset, value, little);
  return (data, offset, value) => data.setInt32(offset, value, little);
}

export function parseStream(bytes: Uint8Array): OutputFormat | null {
  const view = streamView(bytes),
    rate = view.getFloat64(0, true);
  const word = (at: number) => view.getUint32(at, true);
  const flags = word(Field.Flags),
    frameBytes = word(Field.FrameBytes),
    channels = word(Field.Channels),
    bits = word(Field.Bits);
  const float = !!(flags & Flag.Float),
    signed = !!(flags & Flag.Signed),
    little = !(flags & Flag.BigEndian),
    planar = !!(flags & Flag.NonInterleaved),
    fraction = (flags & Fraction.Mask) >>> Fraction.Shift;
  if (
    !Number.isInteger(rate) ||
    rate < MIN_RATE ||
    rate > MAX_RATE ||
    word(Field.Format) !== LPCM ||
    flags & ~FLAG_MASK ||
    !(flags & Flag.Packed) ||
    !channels ||
    channels > MAX_CHANNELS ||
    word(Field.PacketFrames) !== 1 ||
    frameBytes !== word(Field.PacketBytes) ||
    frameBytes !== (planar ? 1 : channels) * (bits / BITS_PER_BYTE) ||
    (fraction && (!signed || fraction >= bits)) ||
    !SAMPLE_BITS.includes(bits) ||
    (float && (bits !== Bits.Word || signed)) ||
    (!float && bits === Bits.Word && !signed)
  )
    return null;
  const scale = BINARY ** (fraction || bits - 1),
    limit = BINARY ** (bits - 1),
    kind = sampleKind(bits, float, signed),
    write = sampleStore(bits, float, little);
  return {
    rate,
    planar,
    frameBytes,
    channels,
    bits,
    float,
    signed,
    little,
    width: bits / BITS_PER_BYTE,
    sample: (data, offset) => {
      const value = readSample(data, kind, offset, little);
      return float
        ? Number.isFinite(value)
          ? value
          : 0
        : (signed ? value : value - scale) / scale;
    },
    store: float
      ? write
      : (data, offset, value) => {
          const level = Math.max(-limit, Math.min(limit - 1, Math.round(value * scale)));
          write(data, offset, signed ? level : level + limit);
        },
  };
}
