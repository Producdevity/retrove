import { Double } from "./emit-constants";
import { demote, flushedDouble, flushedLane, setLane, storeDouble } from "./emit-float";
import type { Emitter } from "./emitter";
import type { InstructionOf } from "./instruction";
import { vectorLanes } from "./lanes";
import type { VfpFused } from "./vector-instruction";
import { BlockType, Op, Type } from "./wasm-opcodes";

/** 2^27 + 1 splits a double into two halves whose products are exact. */
const SPLITTER = 134_217_729;
/** Below this magnitude neither the splitting nor the product overflows. */
const EXACT_LIMIT = 1e290;
/** Above this magnitude the error of the product is a normal number. */
const EXACT_MINIMUM = 1e-270;
/** 2^-600 and 2^600 bring larger operands below the limit and their result back. */
const Scale = { Down: 2.409919865102884e-181, Up: 4.149515568880993e180 } as const;
const ONE = 1n;
const Local = {
  A: 0,
  B: 1,
  C: 2,
  Product: 3,
  Error: 4,
  High: 5,
  Low: 6,
  Sum: 7,
  Rest: 8,
  Scale: 13,
} as const;
const Split = { AHigh: 9, ALow: 10, BHigh: 11, BLow: 12 } as const;

/** `sum + error` = `a + b` exactly. */
function exactSum(e: Emitter, a: number, b: number, sum: number, error: number): void {
  const { c } = e,
    [part] = e.f;
  c.get(a).get(b).op(Op.F64Add).set(sum);
  c.get(sum).get(a).op(Op.F64Sub).set(part);
  c.get(a).get(sum).get(part).op(Op.F64Sub, Op.F64Sub);
  c.get(b).get(part).op(Op.F64Sub, Op.F64Add).set(error);
}

/** Makes `sum` odd when `error` is not zero, so that rounding it again gives what rounding once would. */
function roundToOdd(e: Emitter, sum: number, error: number): void {
  const { c } = e,
    [bits] = e.x;
  c.get(sum).op(Op.I64ReinterpretF64).set(bits);
  c.get(error).op(Op.F64Abs).f64(0).op(Op.F64Gt);
  c.get(bits).op(Op.I32WrapI64).i32(1).op(Op.I32And, Op.I32Eqz, Op.I32And);
  c.op(Op.If, BlockType.Empty);
  c.get(bits).i64(ONE).i64(-ONE);
  c.get(error).f64(0).op(Op.F64Gt).get(sum).f64(0).op(Op.F64Gt, Op.I32Eq);
  c.op(Op.Select, Op.I64Add, Op.F64ReinterpretI64).set(sum).op(Op.End);
}

/** `error` = `a * b - product` exactly (Dekker). */
function productError(e: Emitter): void {
  const { c } = e,
    local = (k: number) => e.double(k);
  for (const [from, high, low] of [
    [Local.A, Split.AHigh, Split.ALow],
    [Local.B, Split.BHigh, Split.BLow],
  ] as const) {
    const [scaled] = e.f;
    c.get(local(from)).f64(SPLITTER).op(Op.F64Mul).set(scaled);
    c.get(scaled).get(scaled).get(local(from)).op(Op.F64Sub, Op.F64Sub).set(local(high));
    c.get(local(from)).get(local(high)).op(Op.F64Sub).set(local(low));
  }
  const product = (x: number, y: number) => c.get(local(x)).get(local(y)).op(Op.F64Mul);
  product(Split.AHigh, Split.BHigh).get(local(Local.Product)).op(Op.F64Sub);
  product(Split.AHigh, Split.BLow).op(Op.F64Add);
  product(Split.ALow, Split.BHigh).op(Op.F64Add);
  product(Split.ALow, Split.BLow).op(Op.F64Add).set(local(Local.Error));
}

/** Pushes the larger magnitude of two locals; NaN when one is NaN. */
function larger(e: Emitter, a: number, b: number): Emitter["c"] {
  return e.c.get(e.double(a)).op(Op.F64Abs).get(e.double(b)).op(Op.F64Abs, Op.F64Max);
}
function scale(e: Emitter, k: number, factor: number): Emitter["c"] {
  return e.c.get(e.double(k)).f64(factor).op(Op.F64Mul).set(e.double(k));
}

/** Runs `whenA` when A is the larger factor and `whenB` otherwise. */
function byLargerFactor(e: Emitter, whenA: () => void, whenB: () => void): void {
  const { c } = e;
  c.get(e.double(Local.A)).op(Op.F64Abs).get(e.double(Local.B)).op(Op.F64Abs, Op.F64Gt);
  c.op(Op.If, BlockType.Empty);
  whenA();
  c.op(Op.Else);
  whenB();
  c.op(Op.End);
}

/** Scales the product, through its smaller factor, and the addend; the result is scaled `back`. */
function scaleSum(e: Emitter, factor: number, back: number): void {
  const { c } = e;
  byLargerFactor(
    e,
    () => scale(e, Local.B, factor),
    () => scale(e, Local.A, factor),
  );
  scale(e, Local.C, factor);
  c.get(e.double(Local.A)).get(e.double(Local.B)).op(Op.F64Mul).set(e.double(Local.Product));
  c.f64(back).set(e.double(Local.Scale));
}

/** Brings the operands into the exact range: first the factors with an unchanged product, then the whole sum. */
function toExactRange(e: Emitter): void {
  const { c } = e;
  larger(e, Local.A, Local.B).f64(EXACT_LIMIT).op(Op.F64Gt).op(Op.If, BlockType.Empty);
  byLargerFactor(
    e,
    () => {
      scale(e, Local.A, Scale.Down);
      scale(e, Local.B, Scale.Up);
    },
    () => {
      scale(e, Local.A, Scale.Up);
      scale(e, Local.B, Scale.Down);
    },
  );
  c.op(Op.End).f64(1).set(e.double(Local.Scale));
  larger(e, Local.Product, Local.C).f64(EXACT_LIMIT).op(Op.F64Gt).op(Op.If, BlockType.Empty);
  scaleSum(e, Scale.Down, Scale.Up);
  c.op(Op.End);
  larger(e, Local.Product, Local.C).f64(EXACT_MINIMUM).op(Op.F64Lt).op(Op.If, BlockType.Empty);
  scaleSum(e, Scale.Up, Scale.Down);
  c.op(Op.End);
}

/** Pushes the plain sum of the product and the addend, which has the right sign for zeros. */
function plainSum(e: Emitter): void {
  const { c } = e,
    product = e.double(Local.Product),
    isZero = (k: number) => c.get(e.double(k)).f64(0).op(Op.F64Eq);
  // A product that underflows to zero decides the sign of its sum with a zero.
  c.get(product).get(product).get(e.double(Local.C)).op(Op.F64Add);
  isZero(Local.C);
  isZero(Local.A).op(Op.I32Eqz, Op.I32And);
  isZero(Local.B).op(Op.I32Eqz, Op.I32And, Op.Select);
}

/** Pushes `a * b + c` rounded once, after Boldo and Melquiond. */
function fusedDouble(e: Emitter): void {
  const { c } = e,
    [result] = e.f,
    local = (k: number) => e.double(k);
  toExactRange(e);
  larger(e, Local.A, Local.B).f64(EXACT_LIMIT).op(Op.F64Lt);
  larger(e, Local.Product, Local.C).f64(EXACT_LIMIT).op(Op.F64Lt, Op.I32And).op(Op.If, Type.F64);
  productError(e);
  exactSum(e, local(Local.C), local(Local.Error), local(Local.High), local(Local.Low));
  exactSum(e, local(Local.Product), local(Local.High), local(Local.Sum), local(Local.Rest));
  exactSum(e, local(Local.Low), local(Local.Rest), local(Local.High), local(Local.Error));
  roundToOdd(e, local(Local.High), local(Local.Error));
  c.get(local(Local.Sum)).get(local(Local.High)).op(Op.F64Add).set(result);
  plainSum(e);
  c.get(result).get(result).f64(0).op(Op.F64Eq, Op.Select, Op.Else);
  plainSum(e);
  c.op(Op.End).get(local(Local.Scale)).op(Op.F64Mul);
}

interface Operands {
  readonly d: number;
  readonly n: number;
  readonly m: number;
}
const Signs = {
  fma: { product: false, addend: false },
  fms: { product: true, addend: false },
  fnma: { product: true, addend: true },
  fnms: { product: false, addend: true },
} as const;

/** Leaves the operands and their product in the locals. */
function load(e: Emitter, op: VfpFused, { d, n, m }: Operands, push: (r: number) => void): void {
  const { c } = e,
    sign = Signs[op];
  push(n);
  if (sign.product) c.op(Op.F64Neg);
  c.set(e.double(Local.A));
  push(m);
  c.set(e.double(Local.B));
  push(d);
  if (sign.addend) c.op(Op.F64Neg);
  c.set(e.double(Local.C));
  c.get(e.double(Local.A)).get(e.double(Local.B)).op(Op.F64Mul).set(e.double(Local.Product));
}

/** Singles: their product is exact as a double, so only the sum needs care. */
export function fusedSingle(e: Emitter, op: VfpFused, operands: Operands): void {
  const { c } = e,
    sum = e.double(Local.Sum),
    rest = e.double(Local.Rest);
  load(e, op, operands, (lane) => {
    flushedLane(e, lane);
    c.op(Op.F32ReinterpretI32, Op.F64PromoteF32);
  });
  exactSum(e, e.double(Local.Product), e.double(Local.C), sum, rest);
  roundToOdd(e, sum, rest);
  demote(e, sum);
  setLane(e, operands.d);
}

export function emitFused(e: Emitter, i: InstructionOf<"vfused">): void {
  if (!i.double) return fusedSingle(e, i.op, i);
  const { c } = e,
    result = e.double(Local.Sum);
  load(e, i.op, i, (d) => flushedDouble(e, d));
  fusedDouble(e);
  c.set(result).get(result).op(Op.F64Abs).f64(Double.Minimum).op(Op.F64Lt).op(Op.If, Type.F64);
  c.get(result).f64(0).op(Op.F64Mul, Op.Else).get(result).op(Op.End);
  storeDouble(e, i.d);
}

/** NEON VFMA and VFMS. */
export function emitVectorFused(e: Emitter, i: InstructionOf<"vsfused">): void {
  const n = vectorLanes(i.n, i.q),
    m = vectorLanes(i.m, i.q);
  vectorLanes(i.d, i.q).forEach((d, k) => fusedSingle(e, i.op, { d, n: n[k] ?? 0, m: m[k] ?? 0 }));
}
