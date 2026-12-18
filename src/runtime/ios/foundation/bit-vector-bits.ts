export const BITS_PER_BYTE = 8;
const HIGH_BIT = BITS_PER_BYTE - 1;
const HEX = 16;
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

export interface Vector {
  bytes: Uint8Array;
  count: number;
  readonly mutable: boolean;
}
export const byteSize = (bits: number): number => Math.ceil(bits / BITS_PER_BYTE);
const maskOf = (index: number): number => 1 << (HIGH_BIT - (index % BITS_PER_BYTE));

export function bitAt(value: Vector, index: number): number {
  return ((value.bytes[Math.floor(index / BITS_PER_BYTE)] ?? 0) & maskOf(index)) === 0 ? 0 : 1;
}
export function writeBit(value: Vector, index: number, bit: number): void {
  const at = Math.floor(index / BITS_PER_BYTE),
    old = value.bytes[at] ?? 0;
  value.bytes[at] = bit ? old | maskOf(index) : old & ~maskOf(index);
}
/** Zeroes the padding bits after the last bit, so equal vectors have equal bytes. */
export function clearTail(value: Vector): Vector {
  for (let index = value.count; index < value.bytes.length * BITS_PER_BYTE; index++)
    writeBit(value, index, 0);
  return value;
}
export function resize(value: Vector, count: number): void {
  const bytes = new Uint8Array(byteSize(count));
  bytes.set(value.bytes.subarray(0, bytes.length));
  value.bytes = bytes;
  value.count = count;
  clearTail(value);
}
export function describe(value: Vector, pointer: number): string {
  const bits = Array.from({ length: value.count }, (_, i) => bitAt(value, i)).join("");
  return `<CFBitVector 0x${pointer.toString(HEX)}>{count = ${value.count}, values = ${bits}}`;
}
export function hashOf(value: Vector): number {
  let hash = FNV_OFFSET;
  for (const byte of value.bytes) hash = Math.imul(hash ^ byte, FNV_PRIME);
  return (hash ^ value.count) >>> 0;
}
