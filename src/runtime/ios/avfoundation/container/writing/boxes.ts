import { bytesView } from "../../../../audio/files/audio-file-format";
import type { TrackTransform } from "../../track-probe";

const WORD_BYTES = 4;
const HALF_BYTES = 2;
const HEADER_BYTES = 8;
const FIXED_ONE = 0x10000;
/** The third column of a matrix has fewer whole bits. */
const FRACTION_ONE = 0x40000000;
const VERSION_SHIFT = 24;
const encoder = new TextEncoder();

export const text = (value: string): Uint8Array => encoder.encode(value);
/** Big-endian 32-bit words; negative values are stored in two's complement. */
export function words(...values: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * WORD_BYTES),
    view = bytesView(bytes);
  values.forEach((value, index) => view.setUint32(index * WORD_BYTES, value));
  return bytes;
}
export function halves(...values: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * HALF_BYTES),
    view = bytesView(bytes);
  values.forEach((value, index) => view.setUint16(index * HALF_BYTES, value));
  return bytes;
}
export function joinBytes(parts: readonly Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}
/** A box of a QuickTime or MPEG-4 file. */
export function box(name: string, ...content: readonly Uint8Array[]): Uint8Array {
  const size = content.reduce((total, part) => total + part.length, HEADER_BYTES);
  return joinBytes([words(size), text(name), ...content]);
}
/** A box that starts with a version and flags. */
export const fullBox = (
  name: string,
  { version = 0, flags = 0 }: { readonly version?: number; readonly flags?: number },
  ...content: readonly Uint8Array[]
): Uint8Array => box(name, words((version << VERSION_SHIFT) | flags), ...content);

export const fixed = (value: number): number => Math.round(value * FIXED_ONE);
/** The display matrix of a movie or track. */
export const matrix = ({ a, b, c, d, tx, ty }: TrackTransform): Uint8Array =>
  words(
    ...[fixed(a), fixed(b), 0],
    ...[fixed(c), fixed(d), 0],
    ...[fixed(tx), fixed(ty), FRACTION_ONE],
  );
