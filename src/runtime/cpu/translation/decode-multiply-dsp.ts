import { field, flag } from "./bits";
import { ArmField } from "./decode-fields";
import { Register, unsupported, type Instruction } from "./instruction";

/** Registers of a halfword or dual multiply; `ra` is absent for the forms that do not accumulate. */
export interface Operands {
  readonly rd: number;
  readonly rn: number;
  readonly rm: number;
  readonly ra: number | undefined;
}

/** Registers of a multiply that writes the 64-bit pair hi:lo. */
export interface PairOperands {
  readonly lo: number;
  readonly hi: number;
  readonly rn: number;
  readonly rm: number;
}

const usesPC = (...registers: readonly (number | undefined)[]): boolean =>
  registers.includes(Register.PC);

const accumulator = (ra: number | undefined) => (ra === undefined ? {} : { ra });

/** A destination pair of one register, or one that includes PC, is UNPREDICTABLE. */
const invalidPair = ({ lo, hi, rn, rm }: PairOperands): boolean =>
  usesPC(lo, hi, rn, rm) || lo === hi;

/** The Ra field of a form that is its non-accumulating variant when Ra is PC (SMULxy, SMUAD, ...). */
export const optionalAccumulator = (ra: number): number | undefined =>
  ra === Register.PC ? undefined : ra;

/** SMULxy and SMLAxy. */
export function halfMultiply(
  cond: number,
  { rd, rn, rm, ra }: Operands,
  nTop: boolean,
  mTop: boolean,
): Instruction {
  if (usesPC(rd, rn, rm, ra)) return unsupported(cond);
  return { cond, kind: "mulhalf", rd, rn, rm, ...accumulator(ra), nTop, mTop };
}

/** SMULWy and SMLAWy. */
export function wordMultiply(
  cond: number,
  { rd, rn, rm, ra }: Operands,
  mTop: boolean,
): Instruction {
  if (usesPC(rd, rn, rm, ra)) return unsupported(cond);
  return { cond, kind: "mulword", rd, rn, rm, ...accumulator(ra), mTop };
}

/** SMLALxy. */
export function halfLongMultiply(
  cond: number,
  pair: PairOperands,
  nTop: boolean,
  mTop: boolean,
): Instruction {
  if (invalidPair(pair)) return unsupported(cond);
  return { cond, kind: "mulhalflong", ...pair, nTop, mTop };
}

/** SMUAD, SMUSD, SMLAD and SMLSD with their exchanging forms. */
export function dualMultiply(
  cond: number,
  { rd, rn, rm, ra }: Operands,
  exchange: boolean,
  subtract: boolean,
): Instruction {
  if (usesPC(rd, rn, rm, ra)) return unsupported(cond);
  return { cond, kind: "muldual", rd, rn, rm, ...accumulator(ra), exchange, subtract };
}

/** SMLALD, SMLALDX, SMLSLD and SMLSLDX. */
export function dualLongMultiply(
  cond: number,
  pair: PairOperands,
  exchange: boolean,
  subtract: boolean,
): Instruction {
  if (invalidPair(pair)) return unsupported(cond);
  return { cond, kind: "mulduallong", ...pair, exchange, subtract };
}

export function unsignedMultiplyAccumulate2(cond: number, pair: PairOperands): Instruction {
  if (invalidPair(pair)) return unsupported(cond);
  return { cond, kind: "umaal", ...pair };
}

const Encoding = {
  HalfMask: 0x0f900090,
  Half: 0x01000080,
  DualMask: 0x0fb00090,
  Dual: 0x07000010,
} as const;
const Bit = { Long: 22, Subtract: 6, Exchange: 5, NTop: 5, MTop: 6, Word: 5 } as const;
/** Bits 22:21 of the halfword multiply group. */
const HalfForm = { Accumulate: 0b00, Word: 0b01, Long: 0b10, Plain: 0b11 } as const;

/** Rd is bits 19:16, Ra or RdLo bits 15:12, Rm bits 11:8 and Rn bits 3:0 in every ARM multiply. */
const armOperands = (w: number, ra: number | undefined): Operands => ({
  rd: field(w, ArmField.Rn),
  rn: field(w, ArmField.Rm),
  rm: field(w, ArmField.Rs),
  ra,
});

const armPair = (w: number): PairOperands => ({
  hi: field(w, ArmField.Rn),
  lo: field(w, ArmField.Rd),
  rn: field(w, ArmField.Rm),
  rm: field(w, ArmField.Rs),
});

/** ARM (A1) SMULxy, SMLAxy, SMULWy, SMLAWy and SMLALxy; undefined for any other encoding. */
export function decodeArmHalfMultiply(w: number, cond: number): Instruction | undefined {
  if ((w & Encoding.HalfMask) !== Encoding.Half) return undefined;
  const ra = field(w, ArmField.Rd),
    nTop = flag(w, Bit.NTop),
    mTop = flag(w, Bit.MTop);
  const operands = armOperands(w, ra);
  const plain = armOperands(w, undefined);
  switch (field(w, ArmField.Opc1)) {
    case HalfForm.Accumulate:
      return halfMultiply(cond, operands, nTop, mTop);
    case HalfForm.Word:
      if (!flag(w, Bit.Word)) return wordMultiply(cond, operands, mTop);
      return ra === 0 ? wordMultiply(cond, plain, mTop) : unsupported(cond);
    case HalfForm.Long:
      return halfLongMultiply(cond, armPair(w), nTop, mTop);
    default:
      return ra === 0 ? halfMultiply(cond, plain, nTop, mTop) : unsupported(cond);
  }
}

/** ARM (A1) SMUAD, SMUSD, SMLAD, SMLSD, SMLALD and SMLSLD in the media instructions. */
export function decodeArmDualMultiply(w: number, cond: number): Instruction | undefined {
  if ((w & Encoding.DualMask) !== Encoding.Dual) return undefined;
  const exchange = flag(w, Bit.Exchange),
    subtract = flag(w, Bit.Subtract);
  if (flag(w, Bit.Long)) return dualLongMultiply(cond, armPair(w), exchange, subtract);
  const ra = optionalAccumulator(field(w, ArmField.Rd));
  return dualMultiply(cond, armOperands(w, ra), exchange, subtract);
}
