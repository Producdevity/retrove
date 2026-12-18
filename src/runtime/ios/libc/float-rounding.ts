const WIDE_BITS = 64;
const ZERO = 0n;
const ONE = 1n;
const SIGNED_64_MAX = (ONE << BigInt(WIDE_BITS - 1)) - ONE;
const SIGNED_64_MIN = -(ONE << BigInt(WIDE_BITS - 1));
const UNSIGNED_64_MAX = (ONE << BigInt(WIDE_BITS)) - ONE;
const HALF = 0.5;
const RADIX = 2;

/** Rounds to the nearest integer, ties to even (the default rounding mode). */
export function roundEven(n: number): number {
  const i = Math.trunc(n),
    fraction = Math.abs(n - i);
  return fraction < HALF || (fraction === HALF && i % RADIX === 0) ? i : i + Math.sign(n);
}
/** C rounds halves away from zero; Math.round rounds them up. */
export function roundAway(n: number): number {
  return n < 0 ? -Math.round(-n) : Math.round(n);
}
/** Nonrepresentable integer conversions saturate at the compiler-rt boundary. */
export function saturate(n: number, signed: boolean): bigint {
  const high = signed ? SIGNED_64_MAX : UNSIGNED_64_MAX,
    low = signed ? SIGNED_64_MIN : ZERO;
  let value: bigint;
  if (Number.isNaN(n)) value = ZERO;
  else if (n === Infinity) value = high;
  else if (n === -Infinity) value = low;
  else {
    const i = BigInt(Math.trunc(n));
    value = i < low ? low : i > high ? high : i;
  }
  return BigInt.asUintN(WIDE_BITS, value);
}
