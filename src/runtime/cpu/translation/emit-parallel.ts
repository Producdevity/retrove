import { reg } from "./emit-access";
import { Word } from "./emit-constants";
import type { Emitter } from "./emitter";
import type { InstructionOf, ParallelForm } from "./instruction";
import { stateOffset } from "./layout";
import { Op } from "./wasm-opcodes";

/** One result lane: operand lanes at bit positions `n` of rn and `m` of rm, added or subtracted. */
interface Lane {
  readonly n: number;
  readonly m: number;
  readonly add: boolean;
}
interface FormSpec {
  readonly width: number;
  readonly lanes: readonly Lane[];
}

const Width = { Half: 16, Byte: 8 } as const;
const GeBitsPerHalf = 0b11;
const SignShift = Word.Bits - 1;

const straight = (width: number, add: boolean): readonly Lane[] =>
  Array.from({ length: Word.Bits / width }, (_, k) => ({ n: k * width, m: k * width, add }));
/** ASX and SAX pair the low result half with the high half of rm and the high result with its low half. */
const exchange = (lowAdds: boolean): readonly Lane[] => [
  { n: 0, m: Width.Half, add: lowAdds },
  { n: Width.Half, m: 0, add: !lowAdds },
];
const Forms: Record<ParallelForm, FormSpec> = {
  add16: { width: Width.Half, lanes: straight(Width.Half, true) },
  sub16: { width: Width.Half, lanes: straight(Width.Half, false) },
  asx: { width: Width.Half, lanes: exchange(false) },
  sax: { width: Width.Half, lanes: exchange(true) },
  add8: { width: Width.Byte, lanes: straight(Width.Byte, true) },
  sub8: { width: Width.Byte, lanes: straight(Width.Byte, false) },
};

const laneMask = (width: number): number => (1 << width) - 1;

/** Pushes the `width`-bit lane at bit `shift` of a register, sign- or zero-extended. */
function extract(
  e: Emitter,
  register: number,
  pc: number,
  shift: number,
  width: number,
  signed: boolean,
): void {
  const { c } = e;
  reg(e, register, pc);
  if (signed) {
    const left = Word.Bits - width - shift;
    if (left) c.i32(left).op(Op.I32Shl);
    c.i32(Word.Bits - width).op(Op.I32ShrS);
    return;
  }
  if (shift) c.i32(shift).op(Op.I32ShrU);
  if (shift + width < Word.Bits) c.i32(laneMask(width)).op(Op.I32And);
}

/** GE bit(s) of lane `k`: one bit per byte lane, a pair per halfword lane. */
const geBits = (width: number, k: number): number =>
  width === Width.Byte ? 1 << k : GeBitsPerHalf << ((k * Width.Half) / Width.Byte);

/** Pushes 1 when the lane's unsigned add carried out or its (signed or unsigned subtract) result is not negative. */
function lanePassed(e: Emitter, raw: number, width: number, unsignedAdd: boolean): void {
  const { c } = e;
  c.get(raw);
  if (unsignedAdd) c.i32(laneMask(width)).op(Op.I32GtU);
  else c.i32(0).op(Op.I32GeS);
}

/** Clamps `raw` to the signed or unsigned range of a `width`-bit lane. */
function saturate(e: Emitter, raw: number, width: number, signed: boolean): void {
  const { c } = e;
  const high = signed ? (1 << (width - 1)) - 1 : laneMask(width),
    low = signed ? -(1 << (width - 1)) : 0;
  c.i32(high).get(raw).get(raw).i32(high).op(Op.I32GtS, Op.Select).set(raw);
  c.i32(low).get(raw).get(raw).i32(low).op(Op.I32LtS, Op.Select).set(raw);
}

function emitLane(
  e: Emitter,
  pc: number,
  i: InstructionOf<"parallel">,
  index: number,
  lane: Lane,
  width: number,
): void {
  const { c } = e,
    [raw, result, ge] = e.t;
  extract(e, i.rn, pc, lane.n, width, i.signed);
  extract(e, i.rm, pc, lane.m, width, i.signed);
  c.op(lane.add ? Op.I32Add : Op.I32Sub).set(raw);
  if (i.mode === "plain") {
    lanePassed(e, raw, width, lane.add && !i.signed);
    c.i32(geBits(width, index)).op(Op.I32Mul).get(ge).op(Op.I32Or).set(ge);
  } else if (i.mode === "saturate") saturate(e, raw, width, i.signed);
  else c.get(raw).i32(1).op(Op.I32ShrS).set(raw);
  c.get(raw).i32(laneMask(width)).op(Op.I32And);
  if (index) c.i32(index * width).op(Op.I32Shl);
  c.get(result).op(Op.I32Or).set(result);
}

/** S/U/Q/UQ/SH/UH ADD16, ASX, SAX, SUB16, ADD8 and SUB8; only the plain forms write GE. */
export function emitParallel(e: Emitter, pc: number, i: InstructionOf<"parallel">): void {
  const { c, L } = e,
    [, result, ge] = e.t;
  const { width, lanes } = Forms[i.form];
  c.i32(0).set(result).i32(0).set(ge);
  lanes.forEach((lane, index) => emitLane(e, pc, i, index, lane, width));
  if (i.mode === "plain") c.state().get(ge).memory(Op.I32Store, stateOffset(L, L.ge));
  c.get(result).set(e.register(i.rd));
}

/** SEL: each result byte comes from rn where its GE bit is set and from rm otherwise. */
export function emitSelect(e: Emitter, pc: number, i: InstructionOf<"sel">): void {
  const { c, L } = e,
    [ge, mask] = e.t;
  c.state().memory(Op.I32Load, stateOffset(L, L.ge)).set(ge);
  c.i32(0).set(mask);
  for (let k = 0; k < Word.Bytes; k++)
    c.get(ge)
      .i32(k)
      .op(Op.I32ShrU)
      .i32(1)
      .op(Op.I32And)
      .i32(Word.Byte << (k * Width.Byte))
      .op(Op.I32Mul)
      .get(mask)
      .op(Op.I32Or)
      .set(mask);
  reg(e, i.rn, pc);
  c.get(mask).op(Op.I32And);
  reg(e, i.rm, pc);
  c.get(mask).i32(Word.All).op(Op.I32Xor).op(Op.I32And);
  c.op(Op.I32Or).set(e.register(i.rd));
}

/** USAD8 and USADA8: the sum of the absolute differences of the four byte lanes, plus ra. */
export function emitSumAbsolute(e: Emitter, pc: number, i: InstructionOf<"usad8">): void {
  const { c } = e,
    [difference, sum] = e.t;
  if (i.ra === undefined) c.i32(0);
  else reg(e, i.ra, pc);
  c.set(sum);
  for (let k = 0; k < Word.Bytes; k++) {
    extract(e, i.rn, pc, k * Width.Byte, Width.Byte, false);
    extract(e, i.rm, pc, k * Width.Byte, Width.Byte, false);
    c.op(Op.I32Sub).set(difference);
    c.get(sum).get(difference).get(difference).i32(SignShift).op(Op.I32ShrS).op(Op.I32Xor);
    c.get(difference).i32(SignShift).op(Op.I32ShrS).op(Op.I32Sub);
    c.op(Op.I32Add).set(sum);
  }
  c.get(sum).set(e.register(i.rd));
}
