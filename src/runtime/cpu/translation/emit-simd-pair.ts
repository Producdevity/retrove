import {
  apply,
  gatherPair,
  powerOfTwo,
  splatOne,
  ZERO,
  gatherRegister,
  saturatingSum,
  scatterRegister,
  shiftRight,
  shuffle,
  splat,
  VectorBytes,
} from "./emit-simd128";
import { getLane } from "./emit-float";
import type { Emitter } from "./emitter";
import type { InstructionOf } from "./instruction";
import { Lanes } from "./emit-constants";
import type { Accumulate, SimdPairOp } from "./simd-instruction";
import { ElementSize, type ElementBits } from "./vector-instruction";
import { Op } from "./wasm-opcodes";
import { Simd } from "./wasm-simd";

export const Temp = { A: 0, B: 1, Result: 2, D: 3, Scratch: 4, Sum: 5 } as const;
const WordBits = 32;
const ByteBits = 8;
const HALF_VECTOR = 8;
/** Narrow elements come from elements twice as wide. */
const NARROWING = 2;
/** The rounding bit of a doubling product, whose shift is one less than the element size. */
const PRODUCT_ROUNDING = 2;
/** Element size after widening. */
export const Wider = { 8: 16, 16: 32, 32: 64, 64: 64 } as const;
const Pairwise = { padd: "add", pmax: "max", pmin: "min" } as const;

/** Fills `target` with copies of element `index` of Dm. */
function gatherScalar(
  e: Emitter,
  bits: ElementBits,
  m: number,
  index: number,
  target: number,
): void {
  const { c } = e,
    perLane = WordBits / bits;
  getLane(e, Lanes.PerDouble * m + Math.floor(index / perLane));
  c.i32((index % perLane) * bits).op(Op.I32ShrU);
  c.simd(bits === ElementSize.Half ? Simd.I16Splat : Simd.I32Splat).set(target);
}

/** VHADD, VRHADD and VHSUB without the ninth bit an addition would need. */
function halving(e: Emitter, op: "hadd" | "rhadd" | "hsub", bits: ElementBits, u: boolean): void {
  const { c } = e,
    a = e.vector(Temp.A),
    b = e.vector(Temp.B);
  if (op === "hsub") {
    for (const operand of [a, b]) {
      c.get(operand);
      shiftRight(e, bits, u, 1);
    }
    apply(e, "sub", bits);
    c.get(b).get(a).simd(Simd.AndNot);
    splatOne(e, bits);
    c.simd(Simd.And);
    return apply(e, "sub", bits);
  }
  c.get(a)
    .get(b)
    .simd(op === "hadd" ? Simd.And : Simd.Or);
  c.get(a).get(b).simd(Simd.Xor);
  shiftRight(e, bits, u, 1);
  apply(e, op === "hadd" ? "add" : "sub", bits);
}

/** High half of twice the product of signed 16 or 32-bit elements, saturated. */
function multiplyHigh(e: Emitter, round: boolean, bits: ElementBits, q: boolean): void {
  const { c } = e,
    a = e.vector(Temp.A),
    b = e.vector(Temp.B),
    wide = Wider[bits];
  if (round && bits === ElementSize.Half) {
    c.get(a).get(b).simd(Simd.I16MultiplyHighRound);
    return;
  }
  const half = (high: boolean) => {
    for (const operand of [a, b]) {
      c.get(operand);
      if (high) c.get(operand).simd(Simd.Shuffle, ...highHalf);
    }
    apply(e, "mulWide", bits);
    if (round) {
      splat(e, wide, powerOfTwo(bits - PRODUCT_ROUNDING));
      apply(e, "add", wide);
    }
    shiftRight(e, wide, false, bits - 1);
  };
  half(false);
  half(q);
  if (bits === ElementSize.Half) return apply(e, "narrow", bits);
  // Only the product of two minima overflows; it is the one result equal to the minimum.
  const result = e.vector(Temp.Result),
    minimum = powerOfTwo(bits - 1);
  shuffle(e, narrowIndex(bits, 0));
  c.set(result).get(result).get(result);
  splat(e, bits, minimum);
  apply(e, "eq", bits);
  c.simd(Simd.Xor);
}
const highHalf = Array.from(
  { length: VectorBytes },
  (_, index) => (index % HALF_VECTOR) + HALF_VECTOR,
);
/** Shuffle taking the low or high (`offset` in bytes) half of each double-width element. */
export const narrowIndex =
  (bits: ElementBits, offset: number) =>
  (index: number): number => {
    const size = bits / ByteBits;
    return NARROWING * size * Math.floor(index / size) + (index % size) + offset;
  };

/** Pushes the result of `op` on the vectors in the A and B temporaries. */
function pairOperation(
  e: Emitter,
  op: Exclude<SimdPairOp, keyof typeof Pairwise>,
  bits: ElementBits,
  u: boolean,
  q: boolean,
): void {
  const { c } = e,
    a = e.vector(Temp.A),
    b = e.vector(Temp.B);
  switch (op) {
    case "hadd":
    case "rhadd":
    case "hsub":
      return halving(e, op, bits, u);
    case "qadd":
    case "qsub":
      return saturatingSum(e, op === "qsub", bits, u, { a, b, sum: e.vector(Temp.Sum) });
    case "qdmulh":
    case "qrdmulh":
      return multiplyHigh(e, op === "qrdmulh", bits, q);
    case "abd":
      c.get(a).get(b);
      apply(e, "max", bits, u);
      c.get(a).get(b);
      apply(e, "min", bits, u);
      return apply(e, "sub", bits);
    case "tst":
      c.get(a).get(b).simd(Simd.And);
      splat(e, bits, ZERO);
      apply(e, "eq", bits);
      c.simd(Simd.Not);
      return;
    default:
      c.get(a).get(b);
      return apply(e, op, bits, u);
  }
}

/** Adds the vector on the stack to Dd or Qd, or subtracts it, and stores the result. */
export function finish(
  e: Emitter,
  bits: ElementBits,
  target: { readonly d: number; readonly q: boolean; readonly accumulate?: Accumulate | undefined },
): void {
  const { c } = e,
    result = e.vector(Temp.Result),
    { d, q, accumulate } = target;
  if (accumulate) {
    c.set(result);
    gatherRegister(e, d, q, e.vector(Temp.D));
    c.get(e.vector(Temp.D)).get(result);
    apply(e, accumulate, bits);
  }
  scatterRegister(e, d, q, result);
}

export function emitSimdPair(e: Emitter, i: InstructionOf<"vspair">): void {
  const { c } = e,
    a = e.vector(Temp.A),
    b = e.vector(Temp.B),
    { op, bits, unsigned, q } = i;
  if (op === "padd" || op === "pmax" || op === "pmin") {
    const size = bits / ByteBits;
    gatherPair(e, i.n, i.m, a);
    for (const odd of [0, size]) {
      c.get(a).get(a);
      shuffle(e, (index) => narrowIndex(bits, odd)(index) % VectorBytes);
    }
    apply(e, Pairwise[op], bits, unsigned);
  } else {
    gatherRegister(e, i.n, q, a);
    if (i.index === undefined) gatherRegister(e, i.m, q, b);
    else gatherScalar(e, bits, i.m, i.index, b);
    pairOperation(e, op, bits, unsigned, q);
  }
  finish(e, bits, i);
}

/** Pushes the widened elements of a D register held in the low half of `source`. */
function widen(e: Emitter, source: number, bits: ElementBits, unsigned: boolean): void {
  e.c.get(source);
  apply(e, "extend", bits, unsigned);
}

export function emitSimdLong(e: Emitter, i: InstructionOf<"vslong">): void {
  const { c } = e,
    a = e.vector(Temp.A),
    b = e.vector(Temp.B),
    result = e.vector(Temp.Result),
    sum = e.vector(Temp.Sum),
    { op, bits, unsigned } = i,
    wide = Wider[bits];
  gatherRegister(e, i.n, i.wide, a);
  if (i.index === undefined) gatherRegister(e, i.m, false, b);
  else gatherScalar(e, bits, i.m, i.index, b);
  if (op === "mul" || op === "qdmul") {
    c.get(a).get(b);
    apply(e, "mulWide", bits, unsigned);
  } else {
    if (i.wide) c.get(a);
    else widen(e, a, bits, unsigned);
    widen(e, b, bits, unsigned);
    apply(e, op === "add" ? "add" : "sub", wide);
    if (op === "abd") apply(e, "abs", wide);
  }
  if (op !== "qdmul") return finish(e, wide, { d: i.d, q: true, accumulate: i.accumulate });
  c.set(b);
  saturatingSum(e, false, wide, false, { a: b, b, sum });
  if (i.accumulate) {
    c.set(b);
    gatherRegister(e, i.d, true, a);
    saturatingSum(e, i.accumulate === "sub", wide, false, { a, b, sum });
  }
  scatterRegister(e, i.d, true, result);
}

export function emitSimdHigh(e: Emitter, i: InstructionOf<"vshigh">): void {
  const { c } = e,
    result = e.vector(Temp.Result),
    wide = Wider[i.bits];
  for (const register of [i.n, i.m]) {
    gatherRegister(e, register, true, result);
    c.get(result);
  }
  apply(e, i.sub ? "sub" : "add", wide);
  if (i.round) {
    splat(e, wide, powerOfTwo(i.bits - 1));
    apply(e, "add", wide);
  }
  c.set(result).get(result).get(result);
  const at = narrowIndex(i.bits, i.bits / ByteBits);
  shuffle(e, (index) => at(index) % VectorBytes);
  scatterRegister(e, i.d, false, result);
}
