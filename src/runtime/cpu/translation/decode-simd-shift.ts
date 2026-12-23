import { field, flag } from "./bits";
import type { SimdRegisters } from "./decode-neon";
import { simdExpand } from "./decode-neon-immediate";
import { Condition, type Instruction } from "./instruction";
import { ElementSize, type ElementBits } from "./vector-instruction";
import { ArmBit, ArmField } from "./decode-fields";

const cond = Condition.Unconditional;
const Field = {
  A: { shift: 8, width: 4 },
  Imm6: { shift: 16, width: 6 },
  Middle: { shift: 16, width: 3 },
} as const;
const Bit = { Long: 7, Narrow: 6, Clear: 5 } as const;
/** Without L, imm6 below this is the modified-immediate space. */
const SHIFT_MINIMUM = 8;
const LogicLimit = 12;
const Immediate = { Top: 7, MiddleShift: 4 } as const;
const Op = {
  RoundRight: 2,
  RoundRightAdd: 3,
  InsertRight: 4,
  InsertLeft: 5,
  SaturateUnsigned: 6,
  Saturate: 7,
  Narrow: 8,
  SaturateNarrow: 9,
  Lengthen: 10,
} as const;

function elementBits(imm6: number, long: boolean): ElementBits {
  if (long) return ElementSize.Double;
  if (imm6 >= ElementSize.Word) return ElementSize.Word;
  return imm6 >= ElementSize.Half ? ElementSize.Half : ElementSize.Byte;
}

/** VORR and VBIC of a 16 or 32-bit immediate: the odd cmode values below 12. */
function logicImmediate(w: number, { q, d }: SimdRegisters, u: boolean): Instruction | undefined {
  const cmode = field(w, Field.A);
  if (cmode >= LogicLimit || !(cmode & 1)) return undefined;
  const imm8 =
    (Number(u) << Immediate.Top) |
    (field(w, Field.Middle) << Immediate.MiddleShift) |
    field(w, ArmField.Rm);
  const value = simdExpand(0, cmode, imm8);
  if (value === undefined) return undefined;
  return { cond, kind: "vslogicimm", clear: flag(w, Bit.Clear), q, d, value };
}

/** Shifts by an immediate, and the logical operations sharing their encoding space. */
export function decodeSimdShift(w: number, r: SimdRegisters, u: boolean): Instruction | undefined {
  const imm6 = field(w, Field.Imm6),
    long = flag(w, Bit.Long),
    a = field(w, Field.A);
  if (!long && imm6 < SHIFT_MINIMUM) return logicImmediate(w, r, u);
  const bits = elementBits(imm6, long),
    { q, d, m } = r,
    left = long ? imm6 : imm6 - bits,
    right = bits - left,
    base = { cond, bits, unsigned: u, d, m } as const,
    shift = { ...base, kind: "vsshift", q } as const;
  switch (a) {
    case Op.RoundRight:
      return { ...shift, op: "rshr", amount: right };
    case Op.RoundRightAdd:
      return { ...shift, op: "rshr", amount: right, accumulate: "add" };
    case Op.InsertRight:
      return u ? { ...shift, op: "sri", amount: right } : undefined;
    case Op.InsertLeft:
      return u ? { ...shift, op: "sli", amount: left } : undefined;
    case Op.SaturateUnsigned:
      return u ? { ...shift, unsigned: false, op: "qshlu", amount: left } : undefined;
    case Op.Saturate:
      return { ...shift, op: "qshl", amount: left };
    default:
      return long ? undefined : resize(w, a, base, { left, right });
  }
}

/** Narrowing right shifts and lengthening left shifts. */
function resize(
  w: number,
  a: number,
  base: {
    readonly cond: number;
    readonly bits: ElementBits;
    readonly unsigned: boolean;
    readonly d: number;
    readonly m: number;
  },
  { left, right }: { readonly left: number; readonly right: number },
): Instruction | undefined {
  const round = flag(w, Bit.Narrow),
    narrow = { ...base, kind: "vsshiftnarrow", amount: right, round } as const,
    u = base.unsigned;
  // VSHRN has U clear; with it set the signed source saturates to unsigned results.
  if (a === Op.Narrow) return { ...narrow, unsigned: false, saturate: u ? "unsigned" : undefined };
  if (a === Op.SaturateNarrow) return { ...narrow, saturate: u ? "unsigned" : "signed" };
  if (a === Op.Lengthen && !flag(w, ArmBit.Q))
    return { ...base, kind: "vsshiftlong", amount: left };
  return undefined;
}
