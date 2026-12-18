/** Reads argument word n of a call (registers, then the stack). */
export type Argument = (n: number) => number;

const HIGH_WORD = 32n;
const WIDE_BITS = 64;
const DOUBLE_BYTES = 8;
const bits = new DataView(new ArrayBuffer(DOUBLE_BYTES));

/** The 64-bit argument starting at word i; the iOS ABI does not align the pair to an even register. */
export const u64 = (a: Argument, i: number): bigint =>
  BigInt(a(i) >>> 0) | (BigInt(a(i + 1) >>> 0) << HIGH_WORD);
export const i64 = (a: Argument, i: number): bigint => BigInt.asIntN(WIDE_BITS, u64(a, i));
export function f32(a: Argument, i: number): number {
  bits.setUint32(0, a(i), true);
  return bits.getFloat32(0, true);
}
export function f64(a: Argument, i: number): number {
  bits.setBigUint64(0, u64(a, i), true);
  return bits.getFloat64(0, true);
}
/** The single-precision bit pattern of n. */
export function floatWord(n: number): number {
  bits.setFloat32(0, n, true);
  return bits.getUint32(0, true);
}
/** The double-precision bit pattern of n, returned in r0:r1. */
export function doubleWide(n: number): bigint {
  bits.setFloat64(0, n, true);
  return bits.getBigUint64(0, true);
}
