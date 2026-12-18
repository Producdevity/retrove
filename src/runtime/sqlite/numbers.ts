const INT64_BITS = 64;
const WORD_BITS = 32n;
const DOUBLE_BYTES = 8;
const HALVES = 2;
const WORD_MASK = 0xffffffffn;

/** A 64-bit integer from the two guest words that carry it. */
export function int64(low: number, high: number): bigint {
  return BigInt.asIntN(INT64_BITS, (BigInt(high >>> 0) << WORD_BITS) | BigInt(low >>> 0));
}
export function uint64(value: bigint): bigint {
  return BigInt.asUintN(INT64_BITS, value);
}
export function doubleFrom(low: number, high: number): number {
  const view = new DataView(new ArrayBuffer(DOUBLE_BYTES));
  view.setUint32(0, low >>> 0, true);
  view.setUint32(DOUBLE_BYTES / HALVES, high >>> 0, true);
  return view.getFloat64(0, true);
}
export function doubleBits(value: number): bigint {
  const view = new DataView(new ArrayBuffer(DOUBLE_BYTES));
  view.setFloat64(0, value, true);
  return view.getBigUint64(0, true);
}
/** The two guest words of a 64-bit value, low first. */
export function words(value: bigint): [number, number] {
  const bits = uint64(value);
  return [Number(bits & WORD_MASK), Number(bits >> WORD_BITS)];
}
