const HIGH = Uint32Array.BYTES_PER_ELEMENT;
const scratch = new DataView(new ArrayBuffer(HIGH + HIGH));

/** The two argument words of a double. */
export function double(value: number): [number, number] {
  scratch.setFloat64(0, value, true);
  return [scratch.getUint32(0, true), scratch.getUint32(HIGH, true)];
}
export function single(value: number): number {
  scratch.setFloat32(0, value, true);
  return scratch.getUint32(0, true);
}
export const fromWords = (low: number, high: number): number => {
  scratch.setUint32(0, low, true);
  scratch.setUint32(HIGH, high, true);
  return scratch.getFloat64(0, true);
};
export const fromSingle = (word: number): number => {
  scratch.setUint32(0, word, true);
  return scratch.getFloat32(0, true);
};
