import { bit, field, flag } from "./bits";
import { ArmBit, ArmField } from "./decode-fields";
import type { SimdRegisters } from "./decode-neon";
import { decodeSimdTwoRegister } from "./decode-simd-unary";
import { decodeSimdShift } from "./decode-simd-shift";
import { Condition, type Instruction } from "./instruction";
import type { Accumulate, SimdLongOp, SimdPairOp } from "./simd-instruction";
import { ElementSize } from "./vector-instruction";

const cond = Condition.Unconditional;
const Field = {
  A: { shift: 8, width: 4 },
  Size: { shift: 20, width: 2 },
  TableLength: { shift: 8, width: 2 },
} as const;
const Bits = [ElementSize.Byte, ElementSize.Half, ElementSize.Word, ElementSize.Double] as const;
const DOUBLE_SIZE = 3;
const WORD_SIZE = 2;
const Table = { Mask: 0xffb00c10, Value: 0xf3b00800, Keep: 6 } as const;

interface PairForm {
  readonly op: SimdPairOp;
  readonly accumulate?: Accumulate;
  /** Element sizes the operation exists for, as a set of size field values. */
  readonly sizes: ReadonlySet<number>;
  readonly pairwise?: boolean;
}
const AllSizes: ReadonlySet<number> = new Set([0, 1, WORD_SIZE, DOUBLE_SIZE]);
const NarrowSizes: ReadonlySet<number> = new Set([0, 1, WORD_SIZE]);
const ProductSizes: ReadonlySet<number> = new Set([1, WORD_SIZE]);
/** Three registers of the same length, by opcode and bit 4; shifts, logic and floats are decoded elsewhere. */
const Same: Partial<Record<string, PairForm>> = {
  "0-0": { op: "hadd", sizes: NarrowSizes },
  "0-1": { op: "qadd", sizes: AllSizes },
  "1-0": { op: "rhadd", sizes: NarrowSizes },
  "2-0": { op: "hsub", sizes: NarrowSizes },
  "2-1": { op: "qsub", sizes: AllSizes },
  "3-0": { op: "gt", sizes: NarrowSizes },
  "3-1": { op: "ge", sizes: NarrowSizes },
  "6-0": { op: "max", sizes: NarrowSizes },
  "6-1": { op: "min", sizes: NarrowSizes },
  "7-0": { op: "abd", sizes: NarrowSizes },
  "7-1": { op: "abd", sizes: NarrowSizes, accumulate: "add" },
  "10-0": { op: "pmax", sizes: NarrowSizes, pairwise: true },
  "10-1": { op: "pmin", sizes: NarrowSizes, pairwise: true },
};
const Shift = { Plain: 4, Round: 5 } as const;
const CompareBits = 8;
const Product = { High: 11, Magnitude: 14, Fused: 12, Float: 13 } as const;

function sameLength(w: number, r: SimdRegisters, u: boolean): Instruction | undefined {
  const a = field(w, Field.A),
    b = bit(w, ArmBit.Register),
    size = field(w, Field.Size),
    bits = Bits[size] ?? ElementSize.Double,
    base = { cond, bits, unsigned: u, ...r } as const;
  if (a === Shift.Plain || a === Shift.Round)
    return { ...base, kind: "vsshiftreg", round: a === Shift.Round, saturate: b === 1 };
  const form = Same[a + "-" + b];
  if (form) {
    if (!form.sizes.has(size) || (form.pairwise && r.q)) return undefined;
    return { ...base, kind: "vspair", op: form.op, accumulate: form.accumulate };
  }
  if (a === CompareBits && b && size < DOUBLE_SIZE)
    return { ...base, kind: "vspair", op: u ? "eq" : "tst" };
  if (a === Product.High && !b && ProductSizes.has(size))
    return { ...base, kind: "vspair", op: u ? "qrdmulh" : "qdmulh" };
  if (a === Product.High && b && !u && !r.q && size < DOUBLE_SIZE)
    return { ...base, kind: "vspair", op: "padd" };
  const { q, d, n, m } = r;
  if (a === Product.Fused && b && !u && !(size & 1))
    return { cond, kind: "vsfused", op: size ? "fms" : "fma", q, d, n, m };
  if (a === Product.Float && !b && u && size === WORD_SIZE)
    return { cond, kind: "vsmagnitude", op: "abd", q, d, n, m };
  if (a === Product.Magnitude && b && u && !(size & 1))
    return { cond, kind: "vsmagnitude", op: size ? "gt" : "ge", q, d, n, m };
  return undefined;
}

const HighHalf = { Add: 4, Subtract: 6 } as const;
interface LongForm {
  readonly op: SimdLongOp;
  readonly wide?: boolean;
  readonly accumulate?: Accumulate;
}
const Long: Partial<Record<number, LongForm>> = {
  0: { op: "add" },
  1: { op: "add", wide: true },
  2: { op: "sub" },
  3: { op: "sub", wide: true },
  5: { op: "abd", accumulate: "add" },
  7: { op: "abd" },
  8: { op: "mul", accumulate: "add" },
  9: { op: "qdmul", accumulate: "add" },
  10: { op: "mul", accumulate: "sub" },
  11: { op: "qdmul", accumulate: "sub" },
  12: { op: "mul" },
  13: { op: "qdmul" },
};

function differentLength(w: number, r: SimdRegisters, u: boolean): Instruction | undefined {
  const { d, n, m } = r,
    a = field(w, Field.A),
    size = field(w, Field.Size),
    bits = Bits[size] ?? ElementSize.Double,
    base = { cond, bits, unsigned: u, d, n, m } as const;
  if (a === HighHalf.Add || a === HighHalf.Subtract)
    return { ...base, kind: "vshigh", sub: a === HighHalf.Subtract, round: u };
  const form = Long[a];
  if (!form || (form.op === "qdmul" && (u || !size))) return undefined;
  const { op, wide = false, accumulate } = form;
  return { ...base, kind: "vslong", op, wide, accumulate };
}

/** Scalar forms name a 16-bit element of D0-D7 or a 32-bit element of D0-D15. */
function scalar(w: number, size: number): { readonly m: number; readonly index: number } {
  const rm = field(w, ArmField.Rm),
    top = bit(w, ArmBit.M);
  if (size === WORD_SIZE) return { m: rm, index: top };
  return { m: rm & HALF_REGISTERS, index: (top << 1) | (rm >> HALF_INDEX) };
}
const HALF_REGISTERS = 7;
const HALF_INDEX = 3;
const ScalarLong: Partial<Record<number, LongForm>> = {
  2: { op: "mul", accumulate: "add" },
  3: { op: "qdmul", accumulate: "add" },
  6: { op: "mul", accumulate: "sub" },
  7: { op: "qdmul", accumulate: "sub" },
  10: { op: "mul" },
  11: { op: "qdmul" },
};
const ScalarSame: Partial<Record<number, { op: SimdPairOp; accumulate?: Accumulate }>> = {
  0: { op: "mul", accumulate: "add" },
  4: { op: "mul", accumulate: "sub" },
  8: { op: "mul" },
  12: { op: "qdmulh" },
  13: { op: "qrdmulh" },
};

function byScalar(w: number, r: SimdRegisters, u: boolean): Instruction | undefined {
  const a = field(w, Field.A),
    size = field(w, Field.Size),
    { d, n } = r;
  if (!ProductSizes.has(size)) return undefined;
  const bits = size === 1 ? ElementSize.Half : ElementSize.Word,
    base = { cond, bits, d, n, ...scalar(w, size) } as const,
    long = ScalarLong[a],
    same = ScalarSame[a];
  if (long && !(long.op === "qdmul" && u))
    return { ...base, ...long, kind: "vslong", unsigned: u, wide: false };
  // Here the U bit selects the register length.
  return same && { ...base, ...same, kind: "vspair", unsigned: false, q: u };
}

/** NEON element operations that have no dedicated emitter. */
export function decodeSimdElementwise(
  w: number,
  r: SimdRegisters,
  u: boolean,
): Instruction | undefined {
  if (!flag(w, ArmBit.Up)) return sameLength(w, r, u);
  if ((w & Table.Mask) >>> 0 === Table.Value) {
    const count = field(w, Field.TableLength) + 1,
      { d, n, m } = r;
    return { cond, kind: "vstable", keep: flag(w, Table.Keep), count, d, n, m };
  }
  if (flag(w, ArmBit.Register)) return decodeSimdShift(w, r, u);
  if (field(w, Field.Size) === DOUBLE_SIZE) return u ? decodeSimdTwoRegister(w, r) : undefined;
  return flag(w, ArmBit.Q) ? byScalar(w, r, u) : differentLength(w, r, u);
}
