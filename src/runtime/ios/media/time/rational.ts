import { CMTimeFlags } from "../core-media-time";
import type { Parts } from "../core-media-time";

/** CMTimeRoundingMethod. */
export const Rounding = {
  HalfAwayFromZero: 1,
  TowardZero: 2,
  AwayFromZero: 3,
  QuickTime: 4,
  TowardPositiveInfinity: 5,
  TowardNegativeInfinity: 6,
} as const;

/** A CMTime with its epoch, which orders times of different passes over the same timeline. */
export interface Time extends Parts {
  readonly epoch: bigint;
}
const ZERO = 0n;
const ONE = 1n;
const TWO = 2n;
const MAX_VALUE = 0x7fff_ffff_ffff_ffffn;
const MIN_VALUE = -0x8000_0000_0000_0000n;
/** kCMTimeMaxTimescale. */
export const MAX_TIMESCALE = 0x7fffffff;
/** The timescale of results that no timescale can hold exactly. */
const ROUNDED_TIMESCALE = 1_000_000_000;
const DOUBLE_BYTES = 8;
const Double = {
  MantissaBits: 52n,
  ExponentMask: 0x7ffn,
  /** The exponent bias plus the 52 bits of the fraction. */
  Offset: 1075n,
} as const;

export const INVALID: Time = { value: ZERO, timescale: 0, flags: 0, epoch: ZERO };
export const ZERO_TIME: Time = {
  value: ZERO,
  timescale: 1,
  flags: CMTimeFlags.Valid,
  epoch: ZERO,
};
export const infinite = (negative: boolean): Time => ({
  value: ZERO,
  timescale: 0,
  flags:
    CMTimeFlags.Valid | (negative ? CMTimeFlags.NegativeInfinity : CMTimeFlags.PositiveInfinity),
  epoch: ZERO,
});
export const absolute = (value: bigint): bigint => (value < ZERO ? -value : value);
export function divisor(left: bigint, right: bigint): bigint {
  let [a, b] = [absolute(left), absolute(right)];
  while (b) [a, b] = [b, a % b];
  return a;
}
/** The least timescale both scales divide, or the one for rounded results when that is too great. */
export function commonScale(left: number, right: number): number {
  const [a, b] = [BigInt(left), BigInt(right)],
    common = Number((a / divisor(a, b)) * b);
  return common > MAX_TIMESCALE ? ROUNDED_TIMESCALE : common;
}

/** numerator / denominator as an integer; the denominator is positive. */
function rounded(numerator: bigint, denominator: bigint, method: number): bigint {
  const quotient = numerator / denominator,
    rest = absolute(numerator % denominator),
    away = quotient + (numerator < ZERO ? -ONE : ONE);
  if (!rest) return quotient;
  switch (method) {
    case Rounding.TowardZero:
      return quotient;
    case Rounding.AwayFromZero:
      return away;
    case Rounding.TowardPositiveInfinity:
      return numerator > ZERO ? away : quotient;
    case Rounding.TowardNegativeInfinity:
      return numerator < ZERO ? away : quotient;
    default:
      return rest * TWO >= denominator ? away : quotient;
  }
}

export interface Fraction {
  readonly numerator: bigint;
  readonly denominator: bigint;
}
export const fractionOf = ({ value, timescale }: Parts): Fraction => ({
  numerator: value,
  denominator: BigInt(timescale),
});
/** A fraction with a positive denominator. */
export const fraction = (numerator: bigint, denominator: bigint): Fraction =>
  denominator < ZERO
    ? { numerator: -numerator, denominator: -denominator }
    : { numerator, denominator };

/** Exactly the number a double holds. */
export function doubleFraction(value: number): Fraction {
  const view = new DataView(new ArrayBuffer(DOUBLE_BYTES));
  view.setFloat64(0, Math.abs(value));
  const bits = view.getBigUint64(0),
    exponent = (bits >> Double.MantissaBits) & Double.ExponentMask,
    fractionBits = bits & ((ONE << Double.MantissaBits) - ONE);
  const mantissa = exponent ? fractionBits | (ONE << Double.MantissaBits) : fractionBits,
    power = (exponent || ONE) - Double.Offset,
    signed = value < 0 ? -mantissa : mantissa;
  return power < ZERO
    ? { numerator: signed, denominator: ONE << -power }
    : { numerator: signed << power, denominator: ONE };
}

export interface Placement {
  readonly method?: number;
  /** Whether an operand was already rounded. */
  readonly wasRounded?: boolean;
  readonly epoch?: bigint;
}
/**
 * The time of `seconds` at `scale`. The scale is halved while the value overflows, and a value
 * that overflows even in whole seconds is infinite.
 */
export function timeAt(
  { numerator, denominator }: Fraction,
  scale: number,
  { method = Rounding.HalfAwayFromZero, wasRounded = false, epoch = ZERO }: Placement = {},
): Time {
  for (let timescale = scale; timescale >= 1; timescale = timescale >> 1) {
    const scaled = numerator * BigInt(timescale),
      value = rounded(scaled, denominator, method);
    if (value > MAX_VALUE || value < MIN_VALUE) continue;
    const inexact = wasRounded || scaled % denominator !== ZERO;
    const flags = CMTimeFlags.Valid | (inexact ? CMTimeFlags.HasBeenRounded : 0);
    return { value, timescale, flags, epoch };
  }
  return infinite(numerator < ZERO);
}

/** The time of a fraction at `scale`, or at a finer scale that keeps it exact when there is one. */
export function exactTime(seconds: Fraction, scale: number, placement: Placement = {}): Time {
  const needed = seconds.denominator / divisor(seconds.numerator, seconds.denominator);
  const finer =
    needed > BigInt(MAX_TIMESCALE) ? ROUNDED_TIMESCALE : commonScale(scale, Number(needed));
  return timeAt(seconds, finer, placement);
}
