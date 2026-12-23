import { ArchiveFormatError } from "./graph";

const GROUP_BITS = 7;
const GROUP = 0x7f;
const MORE = 0x80;
const GROUP_VALUES = 0x80;
/** NSUInteger has 32 bits, which take at most five groups. */
const MAXIMUM = 0xffffffff;
const MAXIMUM_GROUPS = 5;

/** Packs integers as Foundation does: groups of 7 bits, lowest first, marked when more follow. */
export function encodeVarints(values: readonly number[]): Uint8Array {
  const bytes: number[] = [];
  for (const value of values) {
    let rest = value >>> 0;
    while (rest > GROUP) {
      bytes.push((rest & GROUP) | MORE);
      rest >>>= GROUP_BITS;
    }
    bytes.push(rest);
  }
  return Uint8Array.from(bytes);
}
export function decodeVarints(bytes: Uint8Array): number[] {
  const values: number[] = [];
  let value = 0,
    groups = 0;
  for (const byte of bytes) {
    value += (byte & GROUP) * GROUP_VALUES ** groups++;
    if (value > MAXIMUM || groups > MAXIMUM_GROUPS)
      throw new ArchiveFormatError("Archived packed integer exceeds 32 bits");
    if (byte & MORE) continue;
    values.push(value);
    value = groups = 0;
  }
  if (groups) throw new ArchiveFormatError("Archived packed integers are cut short");
  return values;
}
