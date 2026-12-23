import { WORD_BYTES } from "../../abi/scalars";
import type { DecimalValue } from "./value";

/** NSDecimal: a flags word (exponent:8, length:4, isNegative:1, isCompact:1) then 8 mantissa shorts. */
export const DECIMAL_WORDS = 5;
const EXPONENT_MASK = 0xff;
const EXPONENT_SIGN_SHIFT = 24;
const LENGTH_SHIFT = 8;
const LENGTH_MASK = 0xf;
const NEGATIVE = 0x1000;
const COMPACT = 0x2000;
const MANTISSA_SHORTS = 8;
const SHORT_SHIFT = 16;
const SHORT_BITS = BigInt(SHORT_SHIFT);
const SHORT_MASK = 0xffffn;
const SHORTS_PER_WORD = 2;
const ZERO = BigInt(0);
const TEN = 10n;

export function decimalWords(value: DecimalValue | undefined): number[] {
  const words = new Array<number>(DECIMAL_WORDS).fill(0);
  if (!value) {
    words[0] = NEGATIVE;
    return words;
  }
  const negative = value.coefficient < ZERO;
  let magnitude = negative ? -value.coefficient : value.coefficient;
  const shorts: number[] = [];
  while (magnitude > ZERO) {
    shorts.push(Number(magnitude & SHORT_MASK));
    magnitude >>= SHORT_BITS;
  }
  if (shorts.length > MANTISSA_SHORTS) throw new RangeError("NSDecimal mantissa overflow.");
  const compact = !value.coefficient || value.coefficient % TEN !== ZERO;
  words[0] =
    (shorts.length ? value.exponent & EXPONENT_MASK : 0) |
    (shorts.length << LENGTH_SHIFT) |
    (negative ? NEGATIVE : 0) |
    (compact ? COMPACT : 0);
  shorts.forEach((short, index) => {
    const word = 1 + Math.floor(index / SHORTS_PER_WORD);
    words[word] = ((words[word] ?? 0) | (short << ((index % SHORTS_PER_WORD) * SHORT_SHIFT))) >>> 0;
  });
  return words;
}

/** The parts of an NSDecimal. */
export interface DecimalFields {
  readonly exponent: number;
  /** How many shorts of the mantissa count. */
  readonly length: number;
  readonly negative: boolean;
  readonly compact: boolean;
  /** Little-endian shorts, the lowest first. */
  readonly mantissa: Uint8Array;
}
export const MAXIMUM_LENGTH = MANTISSA_SHORTS;
export const MANTISSA_BYTES = MANTISSA_SHORTS * Uint16Array.BYTES_PER_ELEMENT;

export function decimalFields([flags = 0, ...mantissa]: readonly number[]): DecimalFields {
  return {
    exponent: (flags << EXPONENT_SIGN_SHIFT) >> EXPONENT_SIGN_SHIFT,
    length: (flags >>> LENGTH_SHIFT) & LENGTH_MASK,
    negative: (flags & NEGATIVE) !== 0,
    compact: (flags & COMPACT) !== 0,
    mantissa: new Uint8Array(Uint32Array.from(mantissa).buffer),
  };
}
export function decimalFieldWords(fields: DecimalFields): number[] {
  const flags =
    (fields.exponent & EXPONENT_MASK) |
    (fields.length << LENGTH_SHIFT) |
    (fields.negative ? NEGATIVE : 0) |
    (fields.compact ? COMPACT : 0);
  return [flags, ...new Uint32Array(fields.mantissa.slice().buffer)];
}

/** undefined is NaN. */
export function decimalFromWords(words: readonly number[]): DecimalValue | undefined {
  const flags = words[0] ?? 0;
  const length = (flags >>> LENGTH_SHIFT) & LENGTH_MASK;
  const negative = (flags & NEGATIVE) !== 0;
  if (!length) return negative ? undefined : { coefficient: ZERO, exponent: 0 };
  if (length > MANTISSA_SHORTS) throw new RangeError("Invalid NSDecimal mantissa length.");
  let magnitude = ZERO;
  for (let index = length - 1; index >= 0; index--) {
    const word = words[1 + Math.floor(index / SHORTS_PER_WORD)] ?? 0;
    const short = (word >>> ((index % SHORTS_PER_WORD) * SHORT_SHIFT)) & Number(SHORT_MASK);
    magnitude = (magnitude << SHORT_BITS) | BigInt(short);
  }
  return {
    coefficient: negative ? -magnitude : magnitude,
    exponent: (flags << EXPONENT_SIGN_SHIFT) >> EXPONENT_SIGN_SHIFT,
  };
}

export interface DecimalMemory {
  read(address: number): number;
  write(address: number, value: number): void;
}
export const readDecimal = (memory: DecimalMemory, pointer: number): DecimalValue | undefined =>
  decimalFromWords(
    Array.from({ length: DECIMAL_WORDS }, (_, index) => memory.read(pointer + index * WORD_BYTES)),
  );
export function writeDecimal(
  memory: DecimalMemory,
  pointer: number,
  value: DecimalValue | undefined,
): void {
  decimalWords(value).forEach((word, index) => memory.write(pointer + index * WORD_BYTES, word));
}
