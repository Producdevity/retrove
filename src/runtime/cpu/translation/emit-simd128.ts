import { getLane, setLane } from "./emit-float";
import type { Emitter } from "./emitter";
import { doubleLanes, vectorLanes } from "./lanes";
import type { ElementBits } from "./vector-instruction";
import { Signed, Simd, Unsigned, type SimdOp, type SimdOpName } from "./wasm-simd";

export const VectorBytes = 16;
const DoubleBytes = 8;
const ByteBits = 8;
const WordBits = 32;
const RADIX = 2;
export const ZERO = 0n;
export const ONE = 1n;
const Splat = {
  8: Simd.I8Splat,
  16: Simd.I16Splat,
  32: Simd.I32Splat,
  64: Simd.I64Splat,
} as const;

/** Bytes 0-15 select from the first operand of a shuffle and 16-31 from the second. */
export const bytes = (at: (index: number) => number): number[] =>
  Array.from({ length: VectorBytes }, (_, index) => at(index));

/** Copies up to four 32-bit lanes into a 128-bit local; with `clear` missing lanes are zero. */
export function gather(e: Emitter, lanes: readonly number[], target: number, clear = false): void {
  const { c } = e,
    words = c.wordsOf(target);
  if (words) {
    words.forEach((word, k) => {
      const lane = lanes[k];
      if (lane === undefined) c.i32(0);
      else getLane(e, lane);
      c.set(word);
    });
    return;
  }
  if (clear) c.simd(Simd.Const, ...bytes(() => 0));
  lanes.forEach((lane, k) => {
    getLane(e, lane);
    if (k || clear) c.simd(Simd.I32Replace, k);
    else c.simd(Simd.I32Splat);
  });
  c.set(target);
}
/** Stores the vector on the stack into 32-bit lanes. */
export function scatter(e: Emitter, lanes: readonly number[], temp: number): void {
  const words = e.c.set(temp).wordsOf(temp);
  lanes.forEach((lane, k) => {
    if (words) e.c.get(words[k] ?? 0);
    else e.c.get(temp).simd(Simd.I32Extract, k);
    setLane(e, lane);
  });
}
export const gatherRegister = (e: Emitter, d: number, q: boolean, target: number): void =>
  gather(e, vectorLanes(d, q), target);
export const scatterRegister = (e: Emitter, d: number, q: boolean, temp: number): void =>
  scatter(e, vectorLanes(d, q), temp);
/** Gathers Dn and Dm into one vector. */
export const gatherPair = (e: Emitter, n: number, m: number, target: number): void =>
  gather(e, [...doubleLanes(n), ...doubleLanes(m)], target);

/** Applies a lane-wise operation; Wasm must have it for the element size. */
export function apply(e: Emitter, name: SimdOpName, bits: ElementBits, unsigned = false): void {
  const table: SimdOp = (unsigned ? Unsigned : Signed)[name],
    opcode = table[bits];
  if (opcode === undefined) throw new RangeError(`No SIMD ${name} for ${bits}-bit elements`);
  e.c.simd(opcode);
}
export function shuffle(e: Emitter, at: (index: number) => number): void {
  e.c.simd(Simd.Shuffle, ...bytes(at));
}

/** Pushes a vector with `value` in every element. */
export function splat(e: Emitter, bits: ElementBits, value: bigint): void {
  if (bits === ByteBits * DoubleBytes) e.c.i64(BigInt.asIntN(bits, value));
  else e.c.i32(Number(BigInt.asIntN(bits, value)));
  e.c.simd(Splat[bits]);
}

export const powerOfTwo = (exponent: number): bigint => BigInt(RADIX ** exponent);
/** Pushes a vector with 1 in every element. */
export const splatOne = (e: Emitter, bits: ElementBits): void => splat(e, bits, powerOfTwo(0));

/** Shifts the vector on the stack right; a shift by the element size leaves zero or the sign. */
export function shiftRight(e: Emitter, bits: ElementBits, unsigned: boolean, amount: number): void {
  if (unsigned && amount >= bits) {
    e.c.dropVector();
    splat(e, bits, ZERO);
    return;
  }
  e.c.i32(Math.min(amount, bits - 1));
  apply(e, "shr", bits, unsigned);
}
/** Rounding shift: the last bit shifted out is added back. */
export function roundingShiftRight(
  e: Emitter,
  bits: ElementBits,
  unsigned: boolean,
  amount: number,
  temp: number,
): void {
  const { c } = e;
  c.set(temp).get(temp);
  shiftRight(e, bits, unsigned, amount);
  c.get(temp);
  shiftRight(e, bits, unsigned, amount - 1);
  splatOne(e, bits);
  c.simd(Simd.And);
  apply(e, "add", bits);
}

/** Adds or subtracts the vectors in locals `a` and `b` with saturation, for any element size. */
export function saturatingSum(
  e: Emitter,
  sub: boolean,
  bits: ElementBits,
  unsigned: boolean,
  operands: { readonly a: number; readonly b: number; readonly sum: number },
): void {
  const { c } = e,
    { a, b, sum } = operands;
  if (bits < WordBits) {
    c.get(a).get(b);
    return apply(e, sub ? "subSaturate" : "addSaturate", bits, unsigned);
  }
  c.get(a).get(b);
  apply(e, sub ? "sub" : "add", bits);
  c.set(sum);
  if (unsigned) {
    // Carry out of the top bit clamps to all ones, a borrow to zero.
    c.get(sum);
    lessUnsigned(e, bits, sub ? [a, b] : [sum, a]);
    c.simd(sub ? Simd.AndNot : Simd.Or);
    return;
  }
  // Overflow gives the limit with the sign of `a`.
  c.get(a).i32(bits - 1);
  apply(e, "shr", bits);
  splat(e, bits, powerOfTwo(bits - 1) - ONE);
  c.simd(Simd.Xor).get(sum);
  c.get(sum).get(a).simd(Simd.Xor);
  c.get(sub ? a : sum)
    .get(b)
    .simd(Simd.Xor);
  c.simd(Simd.And).i32(bits - 1);
  apply(e, "shr", bits);
  c.simd(Simd.Select);
}
/** Pushes the mask of `x < y`; Wasm has no unsigned compare for 64-bit elements. */
function lessUnsigned(e: Emitter, bits: ElementBits, [x, y]: readonly [number, number]): void {
  const { c } = e;
  if (bits <= WordBits) {
    c.get(x).get(y);
    return apply(e, "lt", bits, true);
  }
  for (const operand of [x, y]) {
    c.get(operand);
    splat(e, bits, powerOfTwo(bits - 1));
    c.simd(Simd.Xor);
  }
  apply(e, "lt", bits);
}
