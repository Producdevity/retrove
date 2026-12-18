import { field, flag } from "./bits";
import {
  saturate16Instruction,
  saturateInstruction,
  saturatingArithmetic,
} from "./decode-saturate";
import { unsupported, type Instruction, type SaturatingOp } from "./instruction";

const Field = {
  Rn: { shift: 0, width: 4 },
  Rd: { shift: 8, width: 4 },
  Rm: { shift: 0, width: 4 },
  Imm3: { shift: 12, width: 3 },
  Imm2: { shift: 6, width: 2 },
  SatImm: { shift: 0, width: 5 },
  SatImm16: { shift: 0, width: 4 },
  Op1: { shift: 4, width: 4 },
  Op2: { shift: 4, width: 4 },
  ArithmeticOp: { shift: 4, width: 2 },
} as const;
const Imm3Shift = 2;
/** Plain binary immediate op (h1 bits 8:4): SSAT and USAT, each with the shift type in bit 1. */
const Op = { ShiftBit: 0b00010, Signed: 0b10000, Unsigned: 0b11000 } as const;
const Bit = { Reserved: 5, Sixteen: 4 } as const;
/** Data processing (register) op1 and op2 of QADD, QDADD, QSUB and QDSUB; op2 bits 1:0 pick the operation. */
const Arithmetic = { Op1: 0b1000, Op2Mask: 0b1100, Op2: 0b1000 } as const;
const ArithmeticOps: Readonly<Record<number, SaturatingOp>> = {
  0b00: "add",
  0b01: "dadd",
  0b10: "sub",
  0b11: "dsub",
};

/**
 * Thumb-2 SSAT, USAT, SSAT16 and USAT16 (plain binary immediate); undefined for other ops. The
 * 16-bit forms are the shifted forms with `sh` set and a zero amount.
 */
export function decodeThumbSaturate(h1: number, h2: number, cond: number): Instruction | undefined {
  const op = field(h1, { shift: 4, width: 5 }),
    base = op & ~Op.ShiftBit;
  if (base !== Op.Signed && base !== Op.Unsigned) return undefined;
  if (flag(h2, Bit.Reserved)) return unsupported(cond);
  const signed = base === Op.Signed,
    rn = field(h1, Field.Rn),
    rd = field(h2, Field.Rd);
  const amount = (field(h2, Field.Imm3) << Imm3Shift) | field(h2, Field.Imm2),
    asr = (op & Op.ShiftBit) !== 0;
  if (asr && amount === 0) {
    if (flag(h2, Bit.Sixteen)) return unsupported(cond);
    return saturate16Instruction(cond, signed, field(h2, Field.SatImm16), rd, rn);
  }
  return saturateInstruction(cond, signed, field(h2, Field.SatImm), rd, rn, { asr, amount });
}

/** QADD, QDADD, QSUB and QDSUB (data processing, register, op1 = 0b1000, op2 = 0b10xx). */
export function decodeThumbSaturatingArithmetic(
  h1: number,
  h2: number,
  cond: number,
): Instruction | undefined {
  if (field(h1, Field.Op1) !== Arithmetic.Op1) return undefined;
  if ((field(h2, Field.Op2) & Arithmetic.Op2Mask) !== Arithmetic.Op2) return undefined;
  const op = ArithmeticOps[field(h2, Field.ArithmeticOp)];
  if (!op) return undefined;
  return saturatingArithmetic(
    cond,
    op,
    field(h2, Field.Rd),
    field(h1, Field.Rn),
    field(h2, Field.Rm),
  );
}
