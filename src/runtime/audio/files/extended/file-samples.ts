import type { StreamFormat } from "../audio-file-format";
import { bytesView } from "../audio-file-format";

const Flag = { Float: 1, BigEndian: 2, Signed: 4 } as const;
const BITS_PER_BYTE = 8;
const BINARY = 2;
const Bits = { Byte: 8, Short: 16, Triple: 24, Double: 64 } as const;
const HIGH_BITS = 16;
const HIGH_PART = 0x10000;

type Store = (view: DataView, at: number, value: number) => void;

function floatStore(bits: number, little: boolean): Store {
  return bits === Bits.Double
    ? (view, at, value) => view.setFloat64(at, value, little)
    : (view, at, value) => view.setFloat32(at, value, little);
}
function integerStore(bits: number, little: boolean): Store {
  switch (bits) {
    case Bits.Byte:
      return (view, at, value) => view.setInt8(at, value);
    case Bits.Short:
      return (view, at, value) => view.setInt16(at, value, little);
    case Bits.Triple:
      return (view, at, value) => {
        // The low half goes at the end that the byte order puts it.
        view.setUint16(little ? at : at + 1, value & (HIGH_PART - 1), little);
        view.setInt8(little ? at + Uint16Array.BYTES_PER_ELEMENT : at, value >> HIGH_BITS);
      };
    default:
      return (view, at, value) => view.setInt32(at, value, little);
  }
}

/** The bytes that a file of linear PCM `format` holds for planar `samples`. */
export function encodeFileSamples(
  format: StreamFormat,
  samples: readonly Float32Array[],
): Uint8Array {
  const { flags, bits, channels, frameBytes } = format,
    frames = samples[0]?.length ?? 0,
    little = !(flags & Flag.BigEndian),
    float = !!(flags & Flag.Float),
    scale = BINARY ** (bits - 1),
    bias = flags & Flag.Signed ? 0 : scale,
    store = float ? floatStore(bits, little) : integerStore(bits, little);
  const bytes = new Uint8Array(frames * frameBytes),
    view = bytesView(bytes);
  for (let channel = 0; channel < channels; channel++) {
    // One channel fills every other, and channels the client lacks are silent.
    const source = samples[samples.length === 1 ? 0 : channel];
    for (let frame = 0; frame < frames; frame++) {
      const value = source?.[frame] ?? 0;
      store(
        view,
        frame * frameBytes + (channel * bits) / BITS_PER_BYTE,
        float ? value : Math.max(-scale, Math.min(scale - 1, Math.round(value * scale))) + bias,
      );
    }
  }
  return bytes;
}
