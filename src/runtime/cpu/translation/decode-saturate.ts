import { field, flag } from "./bits";
import { ArmField } from "./decode-fields";
import { Register, unsupported, type Instruction, type SaturatingOp } from "./instruction";

export interface Shift {
  readonly asr: boolean;
  readonly amount: number;
}

const usesPC = (...registers: readonly number[]): boolean => registers.includes(Register.PC);

/** SSAT saturates to `sat_imm + 1` bits, USAT to `sat_imm` bits. */
const widthOf = (signed: boolean, satImm: number): number => (signed ? satImm + 1 : satImm);

/** SSAT and USAT: PC operands are UNPREDICTABLE. */
export function saturateInstruction(
  cond: number,
  signed: boolean,
  satImm: number,
  rd: number,
  rn: number,
  { asr, amount }: Shift,
): Instruction {
  if (usesPC(rd, rn)) return unsupported(cond);
  return { cond, kind: "saturate", signed, width: widthOf(signed, satImm), rd, rn, asr, amount };
}

export function saturate16Instruction(
  cond: number,
  signed: boolean,
  satImm: number,
  rd: number,
  rn: number,
): Instruction {
  if (usesPC(rd, rn)) return unsupported(cond);
  return { cond, kind: "saturate16", signed, width: widthOf(signed, satImm), rd, rn };
}

export function saturatingArithmetic(
  cond: number,
  op: SaturatingOp,
  rd: number,
  rn: number,
  rm: number,
): Instruction {
  if (usesPC(rd, rn, rm)) return unsupported(cond);
  return { cond, kind: "qarith", op, rd, rn, rm };
}

const Encoding = {
  SaturateMask: 0x0fa00030,
  Saturate: 0x06a00010,
  Saturate16Mask: 0x0fb00ff0,
  Saturate16: 0x06a00f30,
  ArithmeticMask: 0x0f900ff0,
  Arithmetic: 0x01000050,
} as const;
const Bit = { Unsigned: 22, Asr: 6 } as const;
const Field = { SatImm16: { shift: 16, width: 4 } } as const;
/** ASR with an encoded amount of 0 shifts by 32. */
const AsrFull = 32;
const ArithmeticOps: Readonly<Record<number, SaturatingOp>> = {
  0b00: "add",
  0b01: "sub",
  0b10: "dadd",
  0b11: "dsub",
};

/** ARM (A1) SSAT, USAT, SSAT16 and USAT16; undefined for any other media encoding. */
export function decodeArmSaturate(w: number, cond: number): Instruction | undefined {
  const rd = field(w, ArmField.Rd),
    rn = field(w, ArmField.Rm),
    signed = !flag(w, Bit.Unsigned);
  if ((w & Encoding.SaturateMask) === Encoding.Saturate) {
    const asr = flag(w, Bit.Asr),
      encoded = field(w, ArmField.ShiftAmount);
    const amount = asr && encoded === 0 ? AsrFull : encoded;
    return saturateInstruction(cond, signed, field(w, ArmField.Msb), rd, rn, { asr, amount });
  }
  if ((w & Encoding.Saturate16Mask) === Encoding.Saturate16)
    return saturate16Instruction(cond, signed, field(w, Field.SatImm16), rd, rn);
  return undefined;
}

/** ARM (A1) QADD, QSUB, QDADD and QDSUB in the miscellaneous instructions; undefined for the others. */
export function decodeArmSaturatingArithmetic(w: number, cond: number): Instruction | undefined {
  if ((w & Encoding.ArithmeticMask) !== Encoding.Arithmetic) return undefined;
  const op = ArithmeticOps[field(w, ArmField.Opc1)];
  if (!op) return undefined;
  return saturatingArithmetic(
    cond,
    op,
    field(w, ArmField.Rd),
    field(w, ArmField.Rn),
    field(w, ArmField.Rm),
  );
}
