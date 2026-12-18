import { reg } from "./emit-access";
import { Double, Word } from "./emit-constants";
import { accumulateQ } from "./emit-saturate";
import type { Emitter } from "./emitter";
import type { InstructionOf } from "./instruction";
import { Op } from "./wasm-opcodes";

const HalfShift = 16n;

/** Pushes the signed halfword of register `n`, widened to 64 bits. */
function half(e: Emitter, pc: number, n: number, top: boolean): void {
  const { c } = e;
  reg(e, n, pc);
  if (!top) c.i32(Word.HalfBits).op(Op.I32Shl);
  c.i32(Word.HalfBits).op(Op.I32ShrS).op(Op.I64ExtendI32S);
}

/** Pushes the exact signed product of two register halfwords as an i64. */
function product(e: Emitter, pc: number, n: [number, boolean], m: [number, boolean]): void {
  half(e, pc, ...n);
  half(e, pc, ...m);
  e.c.op(Op.I64Mul);
}

/** Pushes register `n` sign-extended to 64 bits. */
function signed(e: Emitter, pc: number, n: number): void {
  reg(e, n, pc);
  e.c.op(Op.I64ExtendI32S);
}

/** Pushes register `n` zero-extended to 64 bits. */
function unsigned(e: Emitter, pc: number, n: number): void {
  reg(e, n, pc);
  e.c.op(Op.I64ExtendI32U);
}

/** Pushes the 64-bit value hi:lo. */
function pair(e: Emitter, lo: number, hi: number): void {
  const { c } = e;
  c.get(e.register(hi)).op(Op.I64ExtendI32U).i64(Double.HighShift).op(Op.I64Shl);
  c.get(e.register(lo)).op(Op.I64ExtendI32U).op(Op.I64Or);
}

/** Writes the 64-bit `total` to hi:lo. */
function storePair(e: Emitter, total: number, lo: number, hi: number): void {
  const { c } = e;
  c.get(total).op(Op.I32WrapI64).set(e.register(lo));
  c.get(total).i64(Double.HighShift).op(Op.I64ShrU).op(Op.I32WrapI64).set(e.register(hi));
}

/** Writes the low word of `total` to `rd`; Q is set when `total` does not fit a signed word. */
function storeChecked(e: Emitter, total: number, rd: number): void {
  const { c } = e,
    [result, overflow] = e.t;
  c.get(total).op(Op.I32WrapI64).set(result);
  c.get(result).op(Op.I64ExtendI32S).get(total).op(Op.I64Ne).set(overflow);
  c.get(result).set(e.register(rd));
  accumulateQ(e, overflow);
}

/**
 * Takes the i64 sum on the stack, adds the accumulator `ra` when present and writes the low word
 * to `rd`; `checked` forms set Q when the sum does not fit a signed word.
 */
function storeWord(
  e: Emitter,
  pc: number,
  rd: number,
  ra: number | undefined,
  checked: boolean,
): void {
  const { c } = e,
    [total] = e.x;
  if (ra !== undefined) {
    signed(e, pc, ra);
    c.op(Op.I64Add);
  }
  c.set(total);
  if (checked) storeChecked(e, total, rd);
  else c.get(total).op(Op.I32WrapI64).set(e.register(rd));
}

/** SMULxy and SMLAxy. */
export function emitMultiplyHalf(e: Emitter, pc: number, i: InstructionOf<"mulhalf">): void {
  product(e, pc, [i.rn, i.nTop], [i.rm, i.mTop]);
  storeWord(e, pc, i.rd, i.ra, i.ra !== undefined);
}

/** SMULWy and SMLAWy: the product keeps its top 32 of 48 bits. */
export function emitMultiplyWord(e: Emitter, pc: number, i: InstructionOf<"mulword">): void {
  const { c } = e;
  signed(e, pc, i.rn);
  half(e, pc, i.rm, i.mTop);
  c.op(Op.I64Mul).i64(HalfShift).op(Op.I64ShrS);
  storeWord(e, pc, i.rd, i.ra, i.ra !== undefined);
}

/** SMLALxy. */
export function emitHalfLongMultiply(
  e: Emitter,
  pc: number,
  i: InstructionOf<"mulhalflong">,
): void {
  const [total] = e.x;
  product(e, pc, [i.rn, i.nTop], [i.rm, i.mTop]);
  pair(e, i.lo, i.hi);
  e.c.op(Op.I64Add).set(total);
  storePair(e, total, i.lo, i.hi);
}

/** The two halfword products of rn and rm, with rm's halves swapped for the exchanging forms. */
function dualProducts(
  e: Emitter,
  pc: number,
  i: InstructionOf<"muldual"> | InstructionOf<"mulduallong">,
): void {
  product(e, pc, [i.rn, false], [i.rm, i.exchange]);
  product(e, pc, [i.rn, true], [i.rm, !i.exchange]);
  e.c.op(i.subtract ? Op.I64Sub : Op.I64Add);
}

/** SMUAD, SMUSD, SMLAD and SMLSD; only a subtraction without an accumulator cannot overflow. */
export function emitDualMultiply(e: Emitter, pc: number, i: InstructionOf<"muldual">): void {
  dualProducts(e, pc, i);
  storeWord(e, pc, i.rd, i.ra, i.ra !== undefined || !i.subtract);
}

/** SMLALD and SMLSLD. */
export function emitDualLongMultiply(
  e: Emitter,
  pc: number,
  i: InstructionOf<"mulduallong">,
): void {
  const [total] = e.x;
  dualProducts(e, pc, i);
  pair(e, i.lo, i.hi);
  e.c.op(Op.I64Add).set(total);
  storePair(e, total, i.lo, i.hi);
}

/** UMAAL: rn * rm + lo + hi cannot exceed 64 bits. */
export function emitUnsignedMultiplyAccumulate2(
  e: Emitter,
  pc: number,
  i: InstructionOf<"umaal">,
): void {
  const { c } = e,
    [total] = e.x;
  unsigned(e, pc, i.rn);
  unsigned(e, pc, i.rm);
  c.op(Op.I64Mul);
  unsigned(e, pc, i.lo);
  c.op(Op.I64Add);
  unsigned(e, pc, i.hi);
  c.op(Op.I64Add).set(total);
  storePair(e, total, i.lo, i.hi);
}
