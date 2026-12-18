import { Lanes } from "./emit-constants";
import { flushedDouble, flushedLane, getLane, setLane, storeDouble } from "./emit-float";
import type { Emitter } from "./emitter";
import type { InstructionOf } from "./instruction";
import { Op, Saturating } from "./wasm-opcodes";

const Half = { Bits: 16, Mask: 0xffff, SignedMax: 0x7fff, SignedMin: -0x8000 } as const;
const SignShift = 31;
const Radix = 2;

/** Clamps the i32 on the stack to `[low, high]` with signed or unsigned comparisons. */
function clamp(e: Emitter, low: number, high: number, unsigned: boolean): void {
  const { c } = e,
    [value] = e.t;
  c.set(value).i32(high).get(value).get(value).i32(high);
  c.op(unsigned ? Op.I32GtU : Op.I32GtS)
    .op(Op.Select)
    .set(value);
  if (unsigned) return void c.get(value);
  c.i32(low).get(value).get(value).i32(low).op(Op.I32LtS).op(Op.Select);
}

/** Float to fixed rounds toward zero and saturates to the 16- or 32-bit range. */
function toFixed(e: Emitter, i: InstructionOf<"vfixed">): void {
  const { c } = e,
    [value] = e.t;
  if (i.double) flushedDouble(e, i.d);
  else {
    flushedLane(e, i.d);
    c.op(Op.F32ReinterpretI32, Op.F64PromoteF32);
  }
  c.f64(Radix ** i.fraction).op(Op.F64Mul);
  c.saturating(i.unsigned ? Saturating.I32TruncSatF64U : Saturating.I32TruncSatF64S);
  if (i.half)
    clamp(e, i.unsigned ? 0 : Half.SignedMin, i.unsigned ? Half.Mask : Half.SignedMax, i.unsigned);
  if (!i.double) return setLane(e, i.d);
  c.tee(value);
  setLane(e, Lanes.PerDouble * i.d);
  if (i.unsigned) c.i32(0);
  else c.get(value).i32(SignShift).op(Op.I32ShrS);
  setLane(e, Lanes.PerDouble * i.d + 1);
}

/** Fixed to float reads the low 16 or 32 bits and rounds to nearest. */
function fromFixed(e: Emitter, i: InstructionOf<"vfixed">): void {
  const { c } = e;
  getLane(e, i.double ? Lanes.PerDouble * i.d : i.d);
  if (i.half && i.unsigned) c.i32(Half.Mask).op(Op.I32And);
  else if (i.half) c.i32(Half.Bits).op(Op.I32Shl).i32(Half.Bits).op(Op.I32ShrS);
  c.op(i.unsigned ? Op.F64ConvertI32U : Op.F64ConvertI32S);
  c.f64(Radix ** -i.fraction).op(Op.F64Mul);
  if (i.double) return storeDouble(e, i.d);
  c.op(Op.F32DemoteF64, Op.I32ReinterpretF32);
  setLane(e, i.d);
}

export function emitVfpFixed(e: Emitter, i: InstructionOf<"vfixed">): void {
  if (i.toFixed) toFixed(e, i);
  else fromFixed(e, i);
}
