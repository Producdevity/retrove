/** Test helpers: ARM words and Thumb-2 halfword pairs of the saturating instructions. */
export type SaturatingOpName = "qadd" | "qsub" | "qdadd" | "qdsub";

export interface Shifted {
  readonly asr: boolean;
  readonly amount: number;
}
export type Halfwords = readonly [number, number];

const Arm = {
  Ssat: 0x06a00010,
  Usat: 0x06e00010,
  Ssat16: 0x06a00f30,
  Usat16: 0x06e00f30,
  Always: 0xe0000000,
  SatImm: 16,
  Rd: 12,
  Imm5: 7,
  Asr: 6,
  Condition: 28,
  Rn: 16,
  AmountMask: 0x1f,
} as const;
const ArmQ: Record<SaturatingOpName, number> = {
  qadd: 0xe1000050,
  qsub: 0xe1200050,
  qdadd: 0xe1400050,
  qdsub: 0xe1600050,
};
const Thumb = {
  Ssat: 0xf300,
  Usat: 0xf380,
  Ssat16: 0xf320,
  Usat16: 0xf3a0,
  AsrBit: 5,
  Imm3: 12,
  Rd: 8,
  Imm2: 6,
  Imm2Mask: 3,
  Imm3Shift: 2,
  Arithmetic: 0xfa80,
  ArithmeticLow: 0xf000,
  ArithmeticOp: 4,
  HalfBits: 16,
} as const;
const ThumbQ: Record<SaturatingOpName, number> = { qadd: 0x8, qdadd: 0x9, qsub: 0xa, qdsub: 0xb };

/** SSAT or USAT with the immediate `satImm` as encoded: width - 1 for SSAT, width for USAT. */
export const armSaturate = (
  signed: boolean,
  satImm: number,
  rd: number,
  rn: number,
  { asr, amount }: Shifted,
  condition: number = Arm.Always >>> Arm.Condition,
): number =>
  ((signed ? Arm.Ssat : Arm.Usat) |
    (satImm << Arm.SatImm) |
    (rd << Arm.Rd) |
    ((amount & Arm.AmountMask) << Arm.Imm5) |
    ((asr ? 1 : 0) << Arm.Asr) |
    rn |
    (condition << Arm.Condition)) >>>
  0;

export const armSaturate16 = (signed: boolean, satImm: number, rd: number, rn: number): number =>
  ((signed ? Arm.Ssat16 : Arm.Usat16) |
    Arm.Always |
    (satImm << Arm.SatImm) |
    (rd << Arm.Rd) |
    rn) >>>
  0;

export const armSaturating = (op: SaturatingOpName, rd: number, rn: number, rm: number): number =>
  (ArmQ[op] | (rn << Arm.Rn) | (rd << Arm.Rd) | rm) >>> 0;

export function thumbSaturate(
  signed: boolean,
  satImm: number,
  rd: number,
  rn: number,
  { asr, amount }: Shifted,
): Halfwords {
  const h1 = (signed ? Thumb.Ssat : Thumb.Usat) | ((asr ? 1 : 0) << Thumb.AsrBit) | rn;
  const imm3 = amount >> Thumb.Imm3Shift,
    imm2 = amount & Thumb.Imm2Mask;
  return [h1, (imm3 << Thumb.Imm3) | (rd << Thumb.Rd) | (imm2 << Thumb.Imm2) | satImm];
}

export const thumbSaturate16 = (
  signed: boolean,
  satImm: number,
  rd: number,
  rn: number,
): Halfwords => [(signed ? Thumb.Ssat16 : Thumb.Usat16) | rn, (rd << Thumb.Rd) | satImm];

export const thumbSaturating = (
  op: SaturatingOpName,
  rd: number,
  rn: number,
  rm: number,
): Halfwords => [
  Thumb.Arithmetic | rn,
  Thumb.ArithmeticLow | (rd << Thumb.Rd) | (ThumbQ[op] << Thumb.ArithmeticOp) | rm,
];

/** The halfword pair packed as one little-endian word, as `machine` takes it. */
export const packThumb = ([first, second]: Halfwords): number =>
  (first | (second << Thumb.HalfBits)) >>> 0;
