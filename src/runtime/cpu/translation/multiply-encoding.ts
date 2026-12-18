/** Test helpers: ARM words and Thumb-2 halfword pairs of the multiply group. */
import type { Halfwords } from "./saturate-encoding";

/** Which halves of rn and rm a halfword multiply reads. */
export interface Halves {
  readonly nTop: boolean;
  readonly mTop: boolean;
}
export interface Dual {
  readonly exchange: boolean;
  readonly subtract: boolean;
}
/** Registers written as the 64-bit pair hi:lo. */
export interface PairRegisters {
  readonly lo: number;
  readonly hi: number;
  readonly rn: number;
  readonly rm: number;
}

const Arm = {
  Plain: 0x01600080,
  Accumulate: 0x01000080,
  Word: 0x012000a0,
  WordAccumulate: 0x01200080,
  HalfLong: 0x01400080,
  Dual: 0x07000010,
  DualLong: 0x07400010,
  Umaal: 0x00400090,
  MostSignificant: 0x07500010,
  MostSignificantSubtract: 0x075000d0,
  Always: 14,
  Condition: 28,
  Hi: 16,
  Lo: 12,
  Rm: 8,
  N: 5,
  M: 6,
  Exchange: 5,
  Subtract: 6,
  Round: 5,
  NoAccumulate: 15,
} as const;
const Thumb = {
  Half: 0xfb10,
  Word: 0xfb30,
  DualAdd: 0xfb20,
  DualSubtract: 0xfb40,
  MostSignificant: 0xfb50,
  MostSignificantSubtract: 0xfb60,
  HalfLong: 0xfbc0,
  DualLongSubtract: 0xfbd0,
  Umaal: 0xfbe0,
  HalfLongForm: 0x80,
  DualLongForm: 0xc0,
  UmaalForm: 0x60,
  Ra: 12,
  Rd: 8,
  N: 5,
  M: 4,
  NoAccumulate: 15,
} as const;

const bit = (on: boolean, position: number): number => (on ? 1 : 0) << position;
const accumulator = (ra: number | undefined, none: number): number => ra ?? none;
const armCondition = (condition: number): number => condition << Arm.Condition;
const arm = (word: number, condition: number): number => (word | armCondition(condition)) >>> 0;
const armRegisters = (rd: number, ra: number, rm: number, rn: number): number =>
  (rd << Arm.Hi) | (ra << Arm.Lo) | (rm << Arm.Rm) | rn;

/** SMULxy, or SMLAxy when `ra` is given. */
export const armHalfMultiply = (
  rd: number,
  rn: number,
  rm: number,
  ra: number | undefined,
  { nTop, mTop }: Halves,
  condition: number = Arm.Always,
): number =>
  arm(
    (ra === undefined ? Arm.Plain : Arm.Accumulate) |
      armRegisters(rd, accumulator(ra, 0), rm, rn) |
      bit(nTop, Arm.N) |
      bit(mTop, Arm.M),
    condition,
  );

/** SMULWy, or SMLAWy when `ra` is given. */
export const armWordMultiply = (
  rd: number,
  rn: number,
  rm: number,
  ra: number | undefined,
  mTop: boolean,
  condition: number = Arm.Always,
): number =>
  arm(
    (ra === undefined ? Arm.Word : Arm.WordAccumulate) |
      armRegisters(rd, accumulator(ra, 0), rm, rn) |
      bit(mTop, Arm.M),
    condition,
  );

export const armHalfLong = (
  { lo, hi, rn, rm }: PairRegisters,
  { nTop, mTop }: Halves,
  condition: number = Arm.Always,
): number =>
  arm(Arm.HalfLong | armRegisters(hi, lo, rm, rn) | bit(nTop, Arm.N) | bit(mTop, Arm.M), condition);

/** SMUAD, SMUSD, SMLAD or SMLSD with their exchanging forms; `ra` is absent for SMUAD and SMUSD. */
export const armDual = (
  rd: number,
  rn: number,
  rm: number,
  ra: number | undefined,
  { exchange, subtract }: Dual,
  condition: number = Arm.Always,
): number =>
  arm(
    Arm.Dual |
      armRegisters(rd, accumulator(ra, Arm.NoAccumulate), rm, rn) |
      bit(exchange, Arm.Exchange) |
      bit(subtract, Arm.Subtract),
    condition,
  );

export const armDualLong = (
  { lo, hi, rn, rm }: PairRegisters,
  { exchange, subtract }: Dual,
  condition: number = Arm.Always,
): number =>
  arm(
    Arm.DualLong |
      armRegisters(hi, lo, rm, rn) |
      bit(exchange, Arm.Exchange) |
      bit(subtract, Arm.Subtract),
    condition,
  );

export const armUmaal = (
  { lo, hi, rn, rm }: PairRegisters,
  condition: number = Arm.Always,
): number => arm(Arm.Umaal | armRegisters(hi, lo, rm, rn), condition);

/** SMMUL, SMMLA or SMMLS, each with its rounding form. */
export const armMostSignificant = (
  rd: number,
  rn: number,
  rm: number,
  ra: number | undefined,
  { subtract, round }: { subtract: boolean; round: boolean },
): number =>
  arm(
    (subtract ? Arm.MostSignificantSubtract : Arm.MostSignificant) |
      armRegisters(rd, accumulator(ra, Arm.NoAccumulate), rm, rn) |
      bit(round, Arm.Round),
    Arm.Always,
  );

const thumbRegisters = (rd: number, ra: number, rm: number): number =>
  (ra << Thumb.Ra) | (rd << Thumb.Rd) | rm;

export const thumbHalfMultiply = (
  rd: number,
  rn: number,
  rm: number,
  ra: number | undefined,
  { nTop, mTop }: Halves,
): Halfwords => [
  Thumb.Half | rn,
  thumbRegisters(rd, accumulator(ra, Thumb.NoAccumulate), rm) |
    bit(nTop, Thumb.N) |
    bit(mTop, Thumb.M),
];

export const thumbWordMultiply = (
  rd: number,
  rn: number,
  rm: number,
  ra: number | undefined,
  mTop: boolean,
): Halfwords => [
  Thumb.Word | rn,
  thumbRegisters(rd, accumulator(ra, Thumb.NoAccumulate), rm) | bit(mTop, Thumb.M),
];

export const thumbDual = (
  rd: number,
  rn: number,
  rm: number,
  ra: number | undefined,
  { exchange, subtract }: Dual,
): Halfwords => [
  (subtract ? Thumb.DualSubtract : Thumb.DualAdd) | rn,
  thumbRegisters(rd, accumulator(ra, Thumb.NoAccumulate), rm) | bit(exchange, Thumb.M),
];

export const thumbHalfLong = (
  { lo, hi, rn, rm }: PairRegisters,
  { nTop, mTop }: Halves,
): Halfwords => [
  Thumb.HalfLong | rn,
  thumbRegisters(hi, lo, rm) | Thumb.HalfLongForm | bit(nTop, Thumb.N) | bit(mTop, Thumb.M),
];

export const thumbDualLong = (
  { lo, hi, rn, rm }: PairRegisters,
  { exchange, subtract }: Dual,
): Halfwords => [
  (subtract ? Thumb.DualLongSubtract : Thumb.HalfLong) | rn,
  thumbRegisters(hi, lo, rm) | Thumb.DualLongForm | bit(exchange, Thumb.M),
];

export const thumbUmaal = ({ lo, hi, rn, rm }: PairRegisters): Halfwords => [
  Thumb.Umaal | rn,
  thumbRegisters(hi, lo, rm) | Thumb.UmaalForm,
];

export const thumbMostSignificant = (
  rd: number,
  rn: number,
  rm: number,
  ra: number | undefined,
  { subtract, round }: { subtract: boolean; round: boolean },
): Halfwords => [
  (subtract ? Thumb.MostSignificantSubtract : Thumb.MostSignificant) | rn,
  thumbRegisters(rd, accumulator(ra, Thumb.NoAccumulate), rm) | bit(round, Thumb.M),
];
