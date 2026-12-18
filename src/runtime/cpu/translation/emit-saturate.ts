import { reg } from "./emit-access";
import { Word } from "./emit-constants";
import type { Emitter } from "./emitter";
import type { InstructionOf } from "./instruction";
import { stateOffset } from "./layout";
import { Op } from "./wasm-opcodes";

interface Range {
  readonly low: number;
  readonly high: number;
}

const Half = { Width: 16, Mask: 0xffff } as const;
const Radix = 2;

/** Inclusive limits of a `width`-bit signed or unsigned integer. */
function rangeOf(signed: boolean, width: number): Range {
  return signed
    ? { low: -(Radix ** (width - 1)), high: Radix ** (width - 1) - 1 }
    : { low: 0, high: Radix ** width - 1 };
}

/** `result` = `value` clamped to `range`; `flag` |= 1 when it had to be. */
function clamp(e: Emitter, value: number, result: number, range: Range, flag: number): void {
  const { c } = e,
    { low, high } = range;
  c.i32(high).get(value).get(value).i32(high).op(Op.I32GtS, Op.Select).set(result);
  c.i32(low).get(result).get(result).i32(low).op(Op.I32LtS, Op.Select).set(result);
  c.get(flag).get(result).get(value).op(Op.I32Ne).op(Op.I32Or).set(flag);
}

/** Q is sticky: it is only ever set from `flag` (0 or 1), never cleared. */
export function accumulateQ(e: Emitter, flag: number): void {
  const { c, L } = e,
    offset = stateOffset(L, L.q);
  c.state().state().memory(Op.I32Load, offset).get(flag).op(Op.I32Or).memory(Op.I32Store, offset);
}

/** SSAT and USAT: the shifted register saturated to `width` bits. */
export function emitSaturate(e: Emitter, pc: number, i: InstructionOf<"saturate">): void {
  const { c } = e,
    [value, result, flag] = e.t;
  reg(e, i.rn, pc);
  // Wasm masks shift counts to five bits, and an ASR by 32 equals an ASR by 31.
  if (i.amount) c.i32(Math.min(i.amount, Word.SignShift)).op(i.asr ? Op.I32ShrS : Op.I32Shl);
  c.set(value).i32(0).set(flag);
  clamp(e, value, result, rangeOf(i.signed, i.width), flag);
  c.get(result).set(e.register(i.rd));
  accumulateQ(e, flag);
}

/** SSAT16 and USAT16: each signed half of the register saturated to `width` bits. */
export function emitSaturate16(e: Emitter, pc: number, i: InstructionOf<"saturate16">): void {
  const { c } = e,
    [value, result, flag, packed] = e.t;
  c.i32(0).set(flag).i32(0).set(packed);
  [Word.HalfBits, 0].forEach((left) => {
    reg(e, i.rn, pc);
    if (left) c.i32(left).op(Op.I32Shl);
    c.i32(Half.Width).op(Op.I32ShrS).set(value);
    clamp(e, value, result, rangeOf(i.signed, i.width), flag);
    c.get(result).i32(Half.Mask).op(Op.I32And);
    if (!left) c.i32(Half.Width).op(Op.I32Shl);
    c.get(packed).op(Op.I32Or).set(packed);
  });
  c.get(packed).set(e.register(i.rd));
  accumulateQ(e, flag);
}

/** `out` = `a` + or - `b` clamped to the signed 32-bit range; `overflow` = 1 when it was clamped. */
function saturatedSum(
  e: Emitter,
  a: number,
  b: number,
  subtract: boolean,
  out: number,
  overflow: number,
): void {
  const { c } = e;
  c.get(a)
    .get(b)
    .op(subtract ? Op.I32Sub : Op.I32Add)
    .set(out);
  c.get(a).get(out).op(Op.I32Xor);
  if (subtract) c.get(a).get(b);
  else c.get(b).get(out);
  c.op(Op.I32Xor, Op.I32And).i32(Word.SignShift).op(Op.I32ShrU).set(overflow);
  c.get(a).i32(Word.SignShift).op(Op.I32ShrS).i32(Word.Magnitude).op(Op.I32Xor);
  c.get(out).get(overflow).op(Op.Select).set(out);
}

/** QADD, QSUB, QDADD and QDSUB: rm +/- rn, where rn is first doubled with saturation for QD*. */
export function emitSaturatingArithmetic(e: Emitter, pc: number, i: InstructionOf<"qarith">): void {
  const { c } = e,
    [minuend, operand, out, overflow, flag] = e.t;
  c.i32(0).set(flag);
  reg(e, i.rn, pc);
  c.set(operand);
  if (i.op === "dadd" || i.op === "dsub") {
    saturatedSum(e, operand, operand, false, out, overflow);
    c.get(out).set(operand).get(flag).get(overflow).op(Op.I32Or).set(flag);
  }
  reg(e, i.rm, pc);
  c.set(minuend);
  saturatedSum(e, minuend, operand, i.op === "sub" || i.op === "dsub", out, overflow);
  c.get(flag).get(overflow).op(Op.I32Or).set(flag);
  c.get(out).set(e.register(i.rd));
  accumulateQ(e, flag);
}
