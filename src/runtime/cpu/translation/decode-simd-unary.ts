import { field, flag } from "./bits";
import { ArmField } from "./decode-fields";
import type { SimdRegisters } from "./decode-neon";
import { Condition, type Instruction } from "./instruction";
import type { SimdUnaryOp } from "./simd-instruction";
import { ElementSize } from "./vector-instruction";

const cond = Condition.Unconditional;
const Field = { Group: { shift: 16, width: 2 }, Op: { shift: 7, width: 4 } } as const;
const Bits = [ElementSize.Byte, ElementSize.Half, ElementSize.Word] as const;
const Group = { Miscellaneous: 0, Compare: 1, Permute: 2 } as const;
const Permute = { Swap: 0, ShiftLong: 6 } as const;
const UNSIGNED_BIT = 7;
/** VMOVN, VQMOVUN and VQMOVN of signed and of unsigned elements, by operation and bit 6. */
const Narrow: Partial<
  Record<number, { readonly unsigned: boolean; readonly saturate?: "signed" | "unsigned" }>
> = {
  8: { unsigned: false },
  9: { unsigned: false, saturate: "unsigned" },
  10: { unsigned: false, saturate: "signed" },
  11: { unsigned: true, saturate: "unsigned" },
};

interface UnaryForm {
  readonly op: SimdUnaryOp;
  /** Largest element size, as a size field value. */
  readonly largest: number;
  readonly accumulate?: "add";
}
const WORD = 2;
const Miscellaneous: Partial<Record<number, UnaryForm>> = {
  0: { op: "rev64", largest: WORD },
  1: { op: "rev32", largest: 1 },
  2: { op: "rev16", largest: 0 },
  4: { op: "paddl", largest: WORD },
  5: { op: "paddl", largest: WORD },
  8: { op: "cls", largest: WORD },
  9: { op: "clz", largest: WORD },
  10: { op: "cnt", largest: 0 },
  12: { op: "paddl", largest: WORD, accumulate: "add" },
  13: { op: "paddl", largest: WORD, accumulate: "add" },
  14: { op: "qabs", largest: WORD },
  15: { op: "qneg", largest: WORD },
};
const Compare: Partial<Record<number, SimdUnaryOp>> = {
  0: "gt",
  1: "ge",
  2: "eq",
  3: "le",
  4: "lt",
  6: "abs",
  7: "neg",
};

/** The two-register miscellaneous forms on integer elements. */
export function decodeSimdTwoRegister(
  w: number,
  { q, d, m }: SimdRegisters,
): Instruction | undefined {
  const size = field(w, ArmField.Size),
    group = field(w, Field.Group),
    code = field(w, Field.Op),
    bits = Bits[size];
  if (!bits) return undefined;
  if (group === Group.Miscellaneous) {
    const form = Miscellaneous[code];
    if (!form || size > form.largest) return undefined;
    const { op, accumulate } = form;
    return {
      cond,
      kind: "vsunary",
      op,
      bits,
      unsigned: flag(w, UNSIGNED_BIT),
      q,
      d,
      m,
      accumulate,
    };
  }
  if (group === Group.Compare) {
    const op = Compare[code];
    return op && { cond, kind: "vsunary", op, bits, unsigned: false, q, d, m };
  }
  if (group !== Group.Permute) return undefined;
  if (code === Permute.Swap && !size) return { cond, kind: "vsswap", q, d, m };
  const narrow = Narrow[(code << 1) | Number(q)];
  if (narrow)
    return { cond, kind: "vsshiftnarrow", bits, amount: 0, round: false, ...narrow, d, m };
  if (code === Permute.ShiftLong && !q)
    return { cond, kind: "vsshiftlong", bits, unsigned: false, amount: bits, d, m };
  return undefined;
}
