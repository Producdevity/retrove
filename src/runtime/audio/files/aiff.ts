import { AudioFileError } from "./types";
import { fourText, LINEAR_PCM, tag } from "./audio-file-format";
import type { StreamFormat } from "./audio-file-format";
import { IMA4_PACKET_BYTES, IMA4_PACKET_FRAMES } from "../codecs/ima4";

const Common = { Channels: 0, Frames: 2, Bits: 6, Rate: 8, Compression: 18 } as const;
/** Bytes of an AIFF COMM chunk, and of the part of an AIFF-C one that this code reads. */
export const COMMON_BYTES = 18;
export const COMPRESSED_COMMON_BYTES = 22;
const Flag = { Float: 1, BigEndian: 2, Signed: 4, Packed: 8 } as const;
const BITS_PER_BYTE = 8;
const FLOAT_BITS = 32;
const BINARY = 2;
const MANTISSA_AT = 2;
const EXPONENT_MASK = 0x7fff;
/** The exponent bias plus the 63 fraction bits of an 80-bit extended number's mantissa. */
const EXPONENT_OFFSET = 16446;

/** The positive 80-bit extended number that AIFF keeps the sample rate in. */
function extended(view: DataView, at: number): number {
  const exponent = (view.getUint16(at) & EXPONENT_MASK) - EXPONENT_OFFSET;
  return Number(view.getBigUint64(at + MANTISSA_AT)) * BINARY ** exponent;
}

/** The stream format of a COMM chunk; `view` is longer for AIFF-C, which names its compression. */
export function aiffFormat(view: DataView): StreamFormat {
  const channels = view.getUint16(Common.Channels),
    rate = extended(view, Common.Rate);
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength),
    compression =
      view.byteLength >= COMPRESSED_COMMON_BYTES ? fourText(bytes, Common.Compression) : "NONE";
  if (compression === "ima4")
    return {
      format: tag("ima4"),
      rate,
      flags: 0,
      packetBytes: IMA4_PACKET_BYTES * channels,
      packetFrames: IMA4_PACKET_FRAMES,
      frameBytes: 0,
      channels,
      bits: 0,
    };
  const float = compression === "fl32" || compression === "FL32";
  if (!float && compression !== "NONE" && compression !== "twos" && compression !== "sowt")
    throw new AudioFileError(tag("fmt?"));
  const bits = float ? FLOAT_BITS : view.getUint16(Common.Bits),
    frameBytes = Math.ceil(bits / BITS_PER_BYTE) * channels;
  return {
    format: LINEAR_PCM,
    rate,
    flags:
      Flag.Packed |
      (float ? Flag.Float : Flag.Signed) |
      (compression === "sowt" ? 0 : Flag.BigEndian),
    packetBytes: frameBytes,
    packetFrames: 1,
    frameBytes,
    channels,
    bits,
  };
}
