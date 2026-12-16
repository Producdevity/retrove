export const WORD_BYTES = 4;
export const GeometryField = { X: 0, Y: 1, Width: 2, Height: 3 } as const;
const scratch = new DataView(new ArrayBuffer(WORD_BYTES));
export function floatFromBits(value: number): number {
  scratch.setUint32(0, value, true);
  return scratch.getFloat32(0, true);
}
export function floatBits(value: number): number {
  scratch.setFloat32(0, value, true);
  return scratch.getUint32(0, true);
}

const doubleScratch = new DataView(new ArrayBuffer(Float64Array.BYTES_PER_ELEMENT));
export function doubleFromBits(low: number, high: number): number {
  doubleScratch.setUint32(0, low, true);
  doubleScratch.setUint32(WORD_BYTES, high, true);
  return doubleScratch.getFloat64(0, true);
}
export function doubleBits(value: number): bigint {
  doubleScratch.setFloat64(0, value, true);
  return doubleScratch.getBigUint64(0, true);
}
export function writeDouble(
  write: (address: number, value: number) => void,
  address: number,
  value: number,
): void {
  doubleScratch.setFloat64(0, value, true);
  write(address, doubleScratch.getUint32(0, true));
  write(address + WORD_BYTES, doubleScratch.getUint32(WORD_BYTES, true));
}
const DOUBLE_WORD_BITS = 32n;
const DOUBLE_WORD_MASK = 0xffff_ffffn;
/** The value of a double returned by a host or guest method. */
export const doubleFromBigInt = (bits: bigint): number =>
  doubleFromBits(Number(bits & DOUBLE_WORD_MASK), Number(bits >> DOUBLE_WORD_BITS));
/** A double as the two words it takes in an argument list. */
export function doubleWords(value: number): [number, number] {
  doubleScratch.setFloat64(0, value, true);
  return [doubleScratch.getUint32(0, true), doubleScratch.getUint32(WORD_BYTES, true)];
}
