import { doubleWide } from "../../ios/libc/float-words";

const WORD_BITS = 32;
const HIGH_WORD = 32n;

export type Words = [low: number, high: number];
/** A 64-bit argument as its two registers. */
export const wideWords = (value: bigint): Words => [
  Number(BigInt.asUintN(WORD_BITS, value)),
  Number(value >> HIGH_WORD),
];
export const doubleWords = (value: number): Words => wideWords(doubleWide(value));
