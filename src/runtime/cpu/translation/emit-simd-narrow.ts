import {
  apply,
  gatherRegister,
  ONE,
  powerOfTwo,
  roundingShiftRight,
  scatterRegister,
  shiftRight,
  shuffle,
  splat,
  VectorBytes,
  ZERO,
} from "./emit-simd128";
import { narrowIndex, Temp, Wider } from "./emit-simd-pair";
import type { Emitter } from "./emitter";
import type { InstructionOf } from "./instruction";
import type { ElementBits } from "./vector-instruction";
import { Simd } from "./wasm-simd";

/** VSHRN and its rounding and saturating forms. */
export function emitSimdShiftNarrow(e: Emitter, i: InstructionOf<"vsshiftnarrow">): void {
  const { c } = e,
    result = e.vector(Temp.Result),
    { bits, unsigned } = i,
    wide = Wider[bits];
  gatherRegister(e, i.m, true, result);
  c.get(result);
  if (i.round) roundingShiftRight(e, wide, unsigned, i.amount, e.vector(Temp.Scratch));
  else shiftRight(e, wide, unsigned, i.amount);
  if (i.saturate) clampWide(e, bits, unsigned, i.saturate === "unsigned");
  c.set(result).get(result).get(result);
  const at = narrowIndex(bits, 0);
  shuffle(e, (index) => at(index) % VectorBytes);
  scatterRegister(e, i.d, false, result);
}
/** Clamps double-width elements to the range of `bits`-wide signed or unsigned results. */
function clampWide(e: Emitter, bits: ElementBits, unsigned: boolean, toUnsigned: boolean): void {
  const { c } = e,
    wide = Wider[bits],
    value = e.vector(Temp.Scratch),
    limit = e.vector(Temp.D);
  const top = powerOfTwo(toUnsigned ? bits : bits - 1);
  const bound = (keep: "lt" | "gt", edge: bigint) => {
    c.set(value);
    splat(e, wide, edge);
    c.set(limit).get(value).get(limit).get(value).get(limit);
    apply(e, keep, wide);
    c.simd(Simd.Select);
  };
  if (unsigned) {
    // 64-bit elements have no unsigned compare: any bit above the range means the limit.
    c.set(value).get(value);
    shiftRight(e, wide, true, bits);
    splat(e, wide, ZERO);
    apply(e, "eq", wide);
    c.set(limit).get(value);
    splat(e, wide, top - ONE);
    c.get(limit).simd(Simd.Select);
    return;
  }
  bound("lt", top - ONE);
  bound("gt", toUnsigned ? ZERO : -top);
}
