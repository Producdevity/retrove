/** Arithmetic in the field of 256 elements that QR codes use. */
const POLYNOMIAL = 0x11d;
const BITS = 8;
/** Its powers are all the other elements but 0. */
const GENERATOR = 2;

export function multiply(first: number, second: number): number {
  let product = 0;
  for (let bit = BITS - 1; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >> (BITS - 1)) * POLYNOMIAL);
    if ((second >> bit) & 1) product ^= first;
  }
  return product;
}
/** The generator polynomial of `degree`, without its leading coefficient. */
export function divisor(degree: number): number[] {
  const result: number[] = Array.from({ length: degree }, (_, index) =>
    Number(index === degree - 1),
  );
  let root = 1;
  for (let step = 0; step < degree; step++) {
    result.forEach((value, index) => {
      result[index] = multiply(value, root) ^ (result[index + 1] ?? 0);
    });
    root = multiply(root, GENERATOR);
  }
  return result;
}
/** The Reed-Solomon error correction bytes of `data`. */
export function remainder(data: readonly number[], by: readonly number[]): number[] {
  const result: number[] = by.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ (result.shift() ?? 0);
    result.push(0);
    by.forEach((value, index) => {
      result[index] = (result[index] ?? 0) ^ multiply(value, factor);
    });
  }
  return result;
}
