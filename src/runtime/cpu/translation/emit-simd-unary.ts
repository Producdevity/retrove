import {
  apply,
  gather,
  gatherRegister,
  ONE,
  powerOfTwo,
  ZERO,
  scatterRegister,
  shiftRight,
  shuffle,
  splat,
  VectorBytes,
} from "./emit-simd128";
import { finish, Temp, Wider } from "./emit-simd-pair";
import { getLane, setLane, singleArithmetic, flushedLane } from "./emit-float";
import { Lanes, Word } from "./emit-constants";
import type { Emitter } from "./emitter";
import type { InstructionOf } from "./instruction";
import { doubleLanes, vectorLanes } from "./lanes";
import type { SimdUnaryOp } from "./simd-instruction";
import { ElementSize, type ElementBits } from "./vector-instruction";
import { Op } from "./wasm-opcodes";
import { Simd } from "./wasm-simd";

const ByteBits = 8;
const WordBits = 32;
const ReverseBytes = { rev64: 8, rev32: 4, rev16: 2 } as const;

/** Leading zeros or sign bits of each element, one element at a time as Wasm has no such operation. */
function countLeading(e: Emitter, i: InstructionOf<"vsunary">): void {
  const { c } = e,
    [packed, value] = e.t,
    m = vectorLanes(i.m, i.q),
    perLane = WordBits / i.bits,
    zeros = i.op === "clz";
  vectorLanes(i.d, i.q).forEach((lane, k) => {
    c.i32(0).set(packed);
    for (let j = 0; j < perLane; j++) {
      getLane(e, m[k] ?? 0);
      c.i32(WordBits - i.bits * (j + 1))
        .op(Op.I32Shl)
        .i32(WordBits - i.bits);
      if (zeros) c.op(Op.I32ShrU).op(Op.I32Clz);
      else {
        // The bits that differ from the sign start after the copies of it.
        c.op(Op.I32ShrS)
          .set(value)
          .get(value)
          .get(value)
          .i32(WordBits - 1);
        c.op(Op.I32ShrS, Op.I32Xor, Op.I32Clz);
      }
      c.i32(WordBits - i.bits + (zeros ? 0 : 1)).op(Op.I32Sub);
      c.i32(i.bits * j)
        .op(Op.I32Shl)
        .get(packed)
        .op(Op.I32Or)
        .set(packed);
    }
    c.get(packed);
    setLane(e, lane);
  });
}

function addPairs(e: Emitter, bits: ElementBits, unsigned: boolean, source: number): void {
  const { c } = e;
  c.get(source);
  if (bits < WordBits) return apply(e, "addPairs", bits, unsigned);
  c.i32(bits);
  apply(e, "shl", ElementSize.Double);
  shiftRight(e, ElementSize.Double, unsigned, bits);
  c.get(source);
  shiftRight(e, ElementSize.Double, unsigned, bits);
  apply(e, "add", ElementSize.Double);
}

/** Pushes the result of `op` on the vector in `source`. */
function unary(e: Emitter, op: SimdUnaryOp, bits: ElementBits, source: number): void {
  const { c } = e,
    highest = powerOfTwo(bits - 1) - ONE;
  c.get(source);
  switch (op) {
    case "rev64":
    case "rev32":
    case "rev16": {
      const group = ReverseBytes[op],
        size = bits / ByteBits;
      c.get(source);
      // Reversing all bytes of a group and those of each element again keeps the elements' own order.
      return shuffle(e, (index) => index ^ (group - 1) ^ (size - 1));
    }
    case "cnt":
      c.simd(Simd.I8Popcount);
      return;
    case "abs":
    case "neg":
      return apply(e, op, bits);
    case "qabs":
      // The magnitude of the minimum is its own bits, one above the largest signed value.
      apply(e, "abs", bits);
      splat(e, bits, highest);
      return apply(e, "min", bits, true);
    case "qneg":
      splat(e, bits, -highest);
      apply(e, "max", bits);
      return apply(e, "neg", bits);
    default:
      return compareZero(e, op, bits, source);
  }
}
function compareZero(e: Emitter, op: SimdUnaryOp, bits: ElementBits, source: number): void {
  const swapped = op === "lt" || op === "le";
  if (swapped) e.c.dropVector();
  splat(e, bits, ZERO);
  if (swapped) e.c.get(source);
  apply(e, op === "eq" ? "eq" : op === "gt" || op === "lt" ? "gt" : "ge", bits);
}

export function emitSimdUnary(e: Emitter, i: InstructionOf<"vsunary">): void {
  if (i.op === "clz" || i.op === "cls") return countLeading(e, i);
  const source = e.vector(Temp.A);
  gatherRegister(e, i.m, i.q, source);
  if (i.op === "paddl") {
    addPairs(e, i.bits, i.unsigned, source);
    return finish(e, Wider[i.bits], i);
  }
  unary(e, i.op, i.bits, source);
  finish(e, i.bits, i);
}

/** VTBL and VTBX: a swizzle reads zero past the table, whose second half is looked up on its own. */
export function emitSimdTable(e: Emitter, i: InstructionOf<"vstable">): void {
  const { c } = e,
    index = e.vector(Temp.A),
    table = e.vector(Temp.B),
    result = e.vector(Temp.Result),
    keep = e.vector(Temp.D);
  gather(e, doubleLanes(i.m), index);
  const lanes = doubleLanes(i.n, i.count);
  for (let half = 0; half * Lanes.PerQuad < lanes.length; half++) {
    gather(e, lanes.slice(half * Lanes.PerQuad, (half + 1) * Lanes.PerQuad), table, true);
    c.get(table).get(index);
    if (half) {
      splat(e, ElementSize.Byte, BigInt(VectorBytes));
      apply(e, "sub", ElementSize.Byte);
    }
    c.simd(Simd.Swizzle);
    if (half) c.simd(Simd.Or);
  }
  if (i.keep) {
    gather(e, doubleLanes(i.d), keep);
    c.get(keep).get(index);
    splat(e, ElementSize.Byte, BigInt(i.count * ByteBits));
    apply(e, "lt", ElementSize.Byte, true);
    c.simd(Simd.Select);
  }
  scatterRegister(e, i.d, false, result);
}

/** VORR and VBIC with a modified immediate. */
export function emitSimdLogicImmediate(e: Emitter, i: InstructionOf<"vslogicimm">): void {
  vectorLanes(i.d, i.q).forEach((lane, k) => {
    const word = Number(BigInt.asIntN(WordBits, i.value >> BigInt(WordBits * (k & 1))));
    getLane(e, lane);
    if (i.clear) e.c.i32(~word).op(Op.I32And);
    else e.c.i32(word).op(Op.I32Or);
    setLane(e, lane);
  });
}

export function emitSimdSwap(e: Emitter, i: InstructionOf<"vsswap">): void {
  const temp = e.laneTemp(0),
    m = vectorLanes(i.m, i.q);
  vectorLanes(i.d, i.q).forEach((lane, k) => {
    const other = m[k] ?? 0;
    getLane(e, lane);
    e.c.set(temp);
    getLane(e, other);
    setLane(e, lane);
    e.c.get(temp);
    setLane(e, other);
  });
}

export function emitSimdMagnitude(e: Emitter, i: InstructionOf<"vsmagnitude">): void {
  const { c } = e,
    n = vectorLanes(i.n, i.q),
    m = vectorLanes(i.m, i.q);
  const magnitude = (lane: number) => {
    flushedLane(e, lane);
    c.i32(Word.Magnitude).op(Op.I32And).op(Op.F32ReinterpretI32);
  };
  vectorLanes(i.d, i.q).forEach((lane, k) => {
    const x = n[k] ?? 0,
      y = m[k] ?? 0;
    if (i.op === "abd") {
      singleArithmetic(e, "sub", lane, x, y);
      getLane(e, lane);
      c.i32(Word.Magnitude).op(Op.I32And);
    } else {
      c.i32(0);
      magnitude(x);
      magnitude(y);
      c.op(i.op === "ge" ? Op.F32Ge : Op.F32Gt).op(Op.I32Sub);
    }
    setLane(e, lane);
  });
}
