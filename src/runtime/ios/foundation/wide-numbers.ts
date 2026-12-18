import { decimalValue } from "./character-set";

const ZERO = BigInt(0);
const ONE = BigInt(1);
const DECIMAL_BASE = 10;
const INT64_VALUE_BIT_COUNT = 63;
const UINT64_BIT_COUNT = 64;
const SIGN_LENGTH = 1;
const SIGNED_PREFIX_LENGTH = 2;
const DECIMAL_RADIX = BigInt(DECIMAL_BASE);
const BINARY_RADIX = 2;
const HEX_BITS = 4;
const INT64_VALUE_BITS = BigInt(INT64_VALUE_BIT_COUNT);
const UINT64_BITS = BigInt(UINT64_BIT_COUNT);
const INT64_MAX = (ONE << INT64_VALUE_BITS) - ONE;
const INT64_MIN_MAGNITUDE = ONE << INT64_VALUE_BITS;
const UINT64_MAX = (ONE << UINT64_BITS) - ONE;
const HEX_DIGIT = /^[0-9a-fA-F]$/u;
const HEX_PREFIX = /^0[xX]/u;
const HEX_PREFIX_LENGTH = 2;

/** A value read from the source and the index just past it. */
export interface Scanned<T> {
  readonly value: T;
  readonly end: number;
}
/** Parses from a position that is already past the characters to skip; `skip` moves past more. */
export type Parser<T> = (
  source: string,
  start: number,
  skip: (at: number) => number,
) => Scanned<T> | null;

function decimalDigits(source: string, start: number, limit: bigint): Scanned<bigint> | null {
  let cursor = start;
  let magnitude = ZERO;
  while (cursor < source.length) {
    const digit = decimalValue(source.charAt(cursor));
    if (digit === undefined) break;
    magnitude = magnitude < limit ? magnitude * DECIMAL_RADIX + BigInt(digit) : limit;
    cursor++;
  }
  return cursor === start ? null : { value: magnitude > limit ? limit : magnitude, end: cursor };
}

/** An optionally signed integer that saturates at the Int64 limits. */
export const signedLongLong: Parser<bigint> = (source, start, skip) => {
  const sign = source.charAt(start);
  const negative = sign === "-";
  const digits = decimalDigits(
    source,
    negative || sign === "+" ? skip(start + 1) : start,
    negative ? INT64_MIN_MAGNITUDE : INT64_MAX,
  );
  return digits && { value: negative ? -digits.value : digits.value, end: digits.end };
};

/** An integer that may start with "+" and saturates at UInt64's maximum; a "-" is not a number. */
export const unsignedLongLong: Parser<bigint> = (source, start, skip) => {
  const sign = source.charAt(start);
  return sign === "-"
    ? null
    : decimalDigits(source, sign === "+" ? skip(start + 1) : start, UINT64_MAX);
};

const hexDigits = (source: string, start: number): number => {
  let cursor = start;
  while (cursor < source.length && HEX_DIGIT.test(source.charAt(cursor))) cursor++;
  return cursor;
};
const hexValue = (digits: string): bigint => (digits ? BigInt(`0x${digits}`) : ZERO);

/** Hexadecimal digits with an optional 0x prefix, saturating at UInt64's maximum. */
export const hexLongLong: Parser<bigint> = (source, start) => {
  const prefixed =
    HEX_PREFIX.test(source.slice(start, start + HEX_PREFIX_LENGTH)) &&
    HEX_DIGIT.test(source.charAt(start + HEX_PREFIX_LENGTH));
  const first = start + (prefixed ? HEX_PREFIX_LENGTH : 0);
  const end = hexDigits(source, first);
  if (end === first) return null;
  const value = hexValue(source.slice(first, end));
  return { value: value > UINT64_MAX ? UINT64_MAX : value, end };
};

/** The C99 hexadecimal floating literal: 0x, hex digits, an optional fraction and a binary exponent. */
export const hexFloat: Parser<number> = (source, start) => {
  const sign = source.charAt(start);
  const negative = sign === "-";
  const prefix = negative || sign === "+" ? start + 1 : start;
  if (!HEX_PREFIX.test(source.slice(prefix, prefix + HEX_PREFIX_LENGTH))) return null;
  const whole = prefix + HEX_PREFIX_LENGTH;
  const wholeEnd = hexDigits(source, whole);
  if (wholeEnd === whole) return null;
  const hasFraction = source.charAt(wholeEnd) === ".";
  const fractionEnd = hasFraction ? hexDigits(source, wholeEnd + 1) : wholeEnd;
  const fraction = hasFraction ? source.slice(wholeEnd + 1, fractionEnd) : "";
  const exponent = binaryExponent(source, hasFraction ? fractionEnd : wholeEnd);
  const mantissa = Number(hexValue(source.slice(whole, wholeEnd) + fraction));
  const magnitude = mantissa * BINARY_RADIX ** (exponent.value - HEX_BITS * fraction.length);
  return { value: negative ? -magnitude : magnitude, end: exponent.end };
};

function binaryExponent(source: string, start: number): Scanned<number> {
  if (!/^[pP]/u.test(source.charAt(start))) return { value: 0, end: start };
  const sign = source.charAt(start + 1);
  const signed = sign === "-" || sign === "+";
  const first = start + (signed ? SIGNED_PREFIX_LENGTH : SIGN_LENGTH);
  let end = first;
  while (end < source.length && /^[0-9]$/u.test(source.charAt(end))) end++;
  if (end === first) return { value: 0, end: start };
  const value = Number(source.slice(first, end));
  return { value: sign === "-" ? -value : value, end };
}
