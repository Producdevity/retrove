/** Test model of the multiply group on unbounded integers, written from the ARM ARM pseudocode. */
const Bits = { Half: 16n, Word: 32n, Long: 64n } as const;
const RoundBias = 0x80000000n;
const WordMask = 0xffffffffn;
const HalfBits = 16;
const Zero = 0n;

export interface WordResult {
  readonly result: number;
  readonly q: number;
}
export interface PairResult {
  readonly lo: number;
  readonly hi: number;
}

export const signedWord = (value: number): bigint =>
  BigInt.asIntN(Number(Bits.Word), BigInt(value));
const unsignedWord = (value: number): bigint => BigInt(value >>> 0);

/** The bottom or top halfword of `value`, sign-extended. */
export const halfword = (value: number, top: boolean): bigint =>
  BigInt.asIntN(Number(Bits.Half), BigInt(value) >> (top ? Bits.Half : Zero));

/** `value` as the destination register, with Q when it does not fit a signed word. */
export function checkedWord(value: bigint): WordResult {
  const stored = BigInt.asIntN(Number(Bits.Word), value);
  return { result: Number(BigInt.asUintN(Number(Bits.Word), stored)), q: stored === value ? 0 : 1 };
}

/** `value` modulo 2^64 split into the registers hi:lo. */
export function pairResult(value: bigint): PairResult {
  const wrapped = BigInt.asUintN(Number(Bits.Long), value);
  return {
    lo: Number(wrapped & WordMask),
    hi: Number(wrapped >> Bits.Word),
  };
}

/** The 64-bit signed value held in hi:lo. */
export const pairValue = (lo: number, hi: number): bigint =>
  BigInt.asIntN(Number(Bits.Long), (unsignedWord(hi) << Bits.Word) | unsignedWord(lo));

export const accumulator = (ra: number | undefined): bigint =>
  ra === undefined ? Zero : signedWord(ra);

export const smlaxy = (
  rn: number,
  rm: number,
  ra: number | undefined,
  nTop: boolean,
  mTop: boolean,
): WordResult => checkedWord(halfword(rn, nTop) * halfword(rm, mTop) + accumulator(ra));

/** SMULWy and SMLAWy: bits 47:16 of the product plus ra << 16, with Q when they do not fit. */
export function smlawy(rn: number, rm: number, ra: number | undefined, mTop: boolean): WordResult {
  const exact = signedWord(rn) * halfword(rm, mTop) + (accumulator(ra) << Bits.Half);
  return checkedWord(exact >> Bits.Half);
}

/** The two halfword products of rn and rm, rm swapped by `exchange`, then summed or subtracted. */
export function dualProducts(rn: number, rm: number, exchange: boolean, subtract: boolean): bigint {
  const swapped = exchange ? ((rm << HalfBits) | (rm >>> HalfBits)) >>> 0 : rm;
  const low = halfword(rn, false) * halfword(swapped, false),
    high = halfword(rn, true) * halfword(swapped, true);
  return subtract ? low - high : low + high;
}

export const smlad = (
  rn: number,
  rm: number,
  ra: number | undefined,
  exchange: boolean,
  subtract: boolean,
): WordResult => checkedWord(dualProducts(rn, rm, exchange, subtract) + accumulator(ra));

/** SMMUL, SMMLA and SMMLS: bits 63:32 of ra:0 plus or minus the product, optionally rounded. */
export function smmla(
  rn: number,
  rm: number,
  ra: number | undefined,
  subtract: boolean,
  round: boolean,
): number {
  const base = accumulator(ra) << Bits.Word,
    product = signedWord(rn) * signedWord(rm);
  const exact = (subtract ? base - product : base + product) + (round ? RoundBias : Zero);
  return checkedWord(exact >> Bits.Word).result;
}

export const umaal = (rn: number, rm: number, lo: number, hi: number): PairResult =>
  pairResult(unsignedWord(rn) * unsignedWord(rm) + unsignedWord(lo) + unsignedWord(hi));
