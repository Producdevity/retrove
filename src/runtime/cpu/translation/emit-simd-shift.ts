import {
  apply,
  gatherRegister,
  ONE,
  powerOfTwo,
  roundingShiftRight,
  scatterRegister,
  splat,
  ZERO,
} from "./emit-simd128";
import { finish, Temp, Wider } from "./emit-simd-pair";
import { getLane, setLane } from "./emit-float";
import type { Emitter } from "./emitter";
import type { InstructionOf } from "./instruction";
import { vectorLanes } from "./lanes";
import type { ElementBits } from "./vector-instruction";
import { Op, Type } from "./wasm-opcodes";
import { Simd } from "./wasm-simd";

const WordBits = 32;
const PER_WIDE = 2;
const WideBits = 64;
const HighShift = 32n;
const ShiftByte = 24;
const Largest = 0x7fff_ffff_ffff_ffffn;

interface Shift {
  readonly bits: ElementBits;
  readonly unsigned: boolean;
  readonly round: boolean;
  readonly saturate: boolean;
  /** A signed source with an unsigned saturated result, as in VQSHLU. */
  readonly clearNegative: boolean;
}

/** Shifts the element in the top bits of i64 `value` right by `-shift`, leaving it right-aligned. */
function shiftDown(e: Emitter, s: Shift, value: number, shift: number): void {
  const { c } = e,
    right = s.unsigned ? Op.I64ShrU : Op.I64ShrS,
    [, , amount] = e.t;
  const shifted = (less: number) => {
    // Counts past 63 leave zero, or the sign.
    c.i32(0)
      .get(shift)
      .op(Op.I32Sub)
      .i32(WideBits - s.bits - less)
      .op(Op.I32Add)
      .set(amount);
    if (s.unsigned) c.get(value).get(amount).op(Op.I64ExtendI32U).op(right).i64(ZERO);
    else
      c.get(value)
        .get(amount)
        .i32(WideBits - 1);
    c.get(amount)
      .i32(WideBits - 1)
      .op(Op.I32LeU, Op.Select);
    if (!s.unsigned) c.op(Op.I64ExtendI32U).op(right);
  };
  shifted(0);
  if (!s.round) return;
  shifted(1);
  c.i64(ONE).op(Op.I64And, Op.I64Add);
}

/** Shifts the element in the top bits of i64 `value` left by `shift`, leaving it right-aligned. */
function shiftUp(e: Emitter, s: Shift, value: number, shift: number): void {
  const { c } = e,
    result = e.x[1],
    unsigned = s.unsigned || s.clearNegative,
    right = unsigned ? Op.I64ShrU : Op.I64ShrS;
  c.get(value).get(shift).op(Op.I64ExtendI32U, Op.I64Shl).i64(ZERO);
  c.get(shift).i32(WideBits).op(Op.I32LtU, Op.Select).set(result);
  if (s.saturate) {
    if (unsigned) c.i64(-ONE);
    else
      c.get(value)
        .i64(BigInt(WideBits - 1))
        .op(Op.I64ShrS)
        .i64(Largest)
        .op(Op.I64Xor);
    c.get(result);
    // Bits were lost unless shifting back restores the value.
    c.get(result).get(shift).op(Op.I64ExtendI32U, right).get(value).op(Op.I64Ne, Op.Select);
    c.set(result);
    if (s.clearNegative)
      c.i64(ZERO).get(result).get(value).i64(ZERO).op(Op.I64LtS, Op.Select).set(result);
  }
  c.get(result)
    .i64(BigInt(WideBits - s.bits))
    .op(right);
}

/** Pushes element `j` of the register at `lanes` in the top bits of an i64. */
function topElement(e: Emitter, lanes: readonly number[], bits: ElementBits, j: number): void {
  const { c } = e;
  if (bits === WideBits) {
    getLane(e, lanes[PER_WIDE * j + 1] ?? 0);
    c.op(Op.I64ExtendI32U).i64(HighShift).op(Op.I64Shl);
    getLane(e, lanes[PER_WIDE * j] ?? 0);
    c.op(Op.I64ExtendI32U, Op.I64Or);
    return;
  }
  const perLane = WordBits / bits,
    position = j % perLane;
  getLane(e, lanes[Math.floor(j / perLane)] ?? 0);
  if (position) c.i32(position * bits).op(Op.I32ShrU);
  c.op(Op.I64ExtendI32U)
    .i64(BigInt(WideBits - bits))
    .op(Op.I64Shl);
}

/** Shifts every element on its own; `amount` pushes the signed count for element `j`. */
function shiftElements(
  e: Emitter,
  s: Shift,
  registers: { readonly d: number; readonly m: number; readonly q: boolean },
  amount: (j: number) => void,
): void {
  const { c } = e,
    [shift, packed] = e.t,
    [value] = e.x,
    m = vectorLanes(registers.m, registers.q),
    d = vectorLanes(registers.d, registers.q),
    results = d.map((_, k) => e.laneTemp(k)),
    perLane = WordBits / s.bits;
  for (let j = 0; j < d.length * perLane; j++) {
    amount(j);
    c.set(shift);
    topElement(e, m, s.bits, j);
    c.set(value);
    c.get(shift).i32(0).op(Op.I32LtS).op(Op.If, Type.I64);
    shiftDown(e, s, value, shift);
    c.op(Op.Else);
    shiftUp(e, s, value, shift);
    c.op(Op.End);
    if (s.bits === WideBits) {
      c.set(value).get(value).op(Op.I32WrapI64);
      c.set(results[PER_WIDE * j] ?? 0);
      c.get(value).i64(HighShift).op(Op.I64ShrU, Op.I32WrapI64);
      c.set(results[PER_WIDE * j + 1] ?? 0);
      continue;
    }
    const position = j % perLane;
    c.op(Op.I32WrapI64);
    if (s.bits < WordBits) c.i32((1 << s.bits) - 1).op(Op.I32And);
    if (position)
      c.i32(position * s.bits)
        .op(Op.I32Shl)
        .get(packed)
        .op(Op.I32Or);
    c.set(position === perLane - 1 ? (results[Math.floor(j / perLane)] ?? 0) : packed);
  }
  d.forEach((lane, k) => {
    c.get(results[k] ?? 0);
    setLane(e, lane);
  });
}

export function emitSimdShiftRegister(e: Emitter, i: InstructionOf<"vsshiftreg">): void {
  const { c } = e,
    n = vectorLanes(i.n, i.q),
    perLane = WordBits / i.bits;
  shiftElements(e, { ...i, clearNegative: false }, i, (j) => {
    getLane(e, n[Math.floor(j / perLane)] ?? 0);
    const position = i.bits === WideBits ? 0 : (j % perLane) * i.bits;
    c.i32(ShiftByte - position)
      .op(Op.I32Shl)
      .i32(ShiftByte)
      .op(Op.I32ShrS);
  });
}

export function emitSimdShift(e: Emitter, i: InstructionOf<"vsshift">): void {
  const { c } = e,
    { op, bits, unsigned, amount } = i,
    source = e.vector(Temp.A);
  if (op === "qshl" || op === "qshlu") {
    const shift = { bits, unsigned, round: false, saturate: true, clearNegative: op === "qshlu" };
    return shiftElements(e, shift, i, () => c.i32(amount));
  }
  gatherRegister(e, i.m, i.q, source);
  if (op === "rshr") {
    c.get(source);
    roundingShiftRight(e, bits, unsigned, amount, e.vector(Temp.Scratch));
    return finish(e, bits, i);
  }
  // VSLI and VSRI keep the destination bits the shifted value does not cover.
  const ones = powerOfTwo(bits) - ONE,
    covered = op === "sli" ? (ones << BigInt(amount)) & ones : ones >> BigInt(amount),
    kept = e.vector(Temp.D);
  gatherRegister(e, i.d, i.q, kept);
  if (covered) {
    c.get(source).i32(amount);
    apply(e, op === "sli" ? "shl" : "shr", bits, true);
  } else splat(e, bits, ZERO);
  c.get(kept);
  splat(e, bits, covered);
  c.simd(Simd.AndNot).simd(Simd.Or);
  scatterRegister(e, i.d, i.q, e.vector(Temp.Result));
}

export function emitSimdShiftLong(e: Emitter, i: InstructionOf<"vsshiftlong">): void {
  const { c } = e,
    source = e.vector(Temp.A);
  gatherRegister(e, i.m, false, source);
  c.get(source);
  apply(e, "extend", i.bits, i.unsigned);
  c.i32(i.amount);
  apply(e, "shl", Wider[i.bits]);
  scatterRegister(e, i.d, true, source);
}
