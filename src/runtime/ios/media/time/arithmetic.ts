import { CMTimeFlags } from "../core-media-time";
import {
  absolute,
  commonScale,
  divisor,
  doubleFraction,
  fraction,
  fractionOf,
  infinite,
  INVALID,
  Rounding,
  timeAt,
  exactTime,
} from "./rational";
import type { Time } from "./rational";

const ZERO = 0n;
const NEGATIVE_ONE = -1n;
const { Valid, HasBeenRounded, PositiveInfinity, NegativeInfinity, Indefinite } = CMTimeFlags;
const IMPLIED = PositiveInfinity | NegativeInfinity | Indefinite;
/** CMTimeMultiplyByFloat64 raises smaller timescales to at least this one. */
const FINE_TIMESCALE = 65536;
/** The order of CMTimeCompare for times that are not comparable as numbers. */
const Rank = { Negative: 0, Numeric: 1, Indefinite: 2, Positive: 3, Invalid: 4 } as const;

export const isValid = ({ flags }: Time): boolean => !!(flags & Valid);
/** A valid time without a usable timescale has no numeric value either. */
export const isNumeric = ({ flags, timescale }: Time): boolean =>
  (flags & (Valid | IMPLIED)) === Valid && timescale > 0;
/** 1 for positive infinity, -1 for negative infinity, else 0. */
export const infinitySign = (time: Time): number =>
  !isValid(time) ? 0 : time.flags & PositiveInfinity ? 1 : time.flags & NegativeInfinity ? -1 : 0;
const INDEFINITE: Time = { ...INVALID, flags: Valid | Indefinite };
const wasRounded = (...times: Time[]): boolean =>
  times.some(({ flags }) => !!(flags & HasBeenRounded));

function rank(time: Time): number {
  if (!isValid(time)) return Rank.Invalid;
  const sign = infinitySign(time);
  if (sign) return sign > 0 ? Rank.Positive : Rank.Negative;
  if (time.flags & Indefinite) return Rank.Indefinite;
  return isNumeric(time) ? Rank.Numeric : Rank.Invalid;
}

export function compare(left: Time, right: Time): number {
  const order = rank(left) - rank(right);
  if (order || rank(left) !== Rank.Numeric) return Math.sign(order);
  if (left.epoch !== right.epoch) return left.epoch < right.epoch ? -1 : 1;
  const difference = left.value * BigInt(right.timescale) - right.value * BigInt(left.timescale);
  return difference < ZERO ? -1 : difference > ZERO ? 1 : 0;
}
export const minimum = (left: Time, right: Time): Time =>
  compare(left, right) <= 0 ? left : right;
export const maximum = (left: Time, right: Time): Time =>
  compare(left, right) >= 0 ? left : right;

function sum(left: Time, right: Time, sign: 1 | -1): Time {
  if (!isValid(left) || !isValid(right)) return INVALID;
  const [first, second] = [infinitySign(left), infinitySign(right) * sign];
  if (first || second) return first + second ? infinite(first + second < 0) : INVALID;
  if ((left.flags | right.flags) & Indefinite) return INDEFINITE;
  if (!isNumeric(left) || !isNumeric(right)) return INVALID;
  if (left.epoch && right.epoch && left.epoch !== right.epoch) return INVALID;
  const [a, b] = [fractionOf(left), fractionOf(right)];
  return timeAt(
    fraction(
      a.numerator * b.denominator + BigInt(sign) * b.numerator * a.denominator,
      a.denominator * b.denominator,
    ),
    commonScale(left.timescale, right.timescale),
    {
      wasRounded: wasRounded(left, right),
      // Two times of one epoch are a duration apart, and durations have epoch zero.
      epoch: left.epoch === right.epoch ? ZERO : left.epoch || right.epoch,
    },
  );
}
export const add = (left: Time, right: Time): Time => sum(left, right, 1);
export const subtract = (left: Time, right: Time): Time => sum(left, right, -1);

export function convertScale(time: Time, scale: number, method: number): Time {
  if (!isNumeric(time)) return time;
  if (scale <= 0) return INVALID;
  const quickTime = scale < time.timescale ? Rounding.TowardZero : Rounding.AwayFromZero;
  const converted = timeAt(fractionOf(time), scale, {
    wasRounded: wasRounded(time),
    epoch: time.epoch,
    method: method === Rounding.QuickTime ? quickTime : method,
  });
  // The caller asked for this scale, so a value that does not fit it is infinite.
  if (converted.timescale !== scale) return infinite(time.value < ZERO);
  if (method !== Rounding.QuickTime) return converted;
  // QuickTime rounding keeps a negative time negative.
  return time.value < ZERO && converted.value === ZERO
    ? { ...converted, value: NEGATIVE_ONE }
    : converted;
}

/** An infinite or indefinite time after multiplying by a number of this sign. */
function scaledSpecial(time: Time, negative: boolean): Time {
  const sign = infinitySign(time);
  if (!sign) return isValid(time) && time.flags & Indefinite ? INDEFINITE : INVALID;
  return infinite(sign < 0 !== negative);
}
export function multiply(time: Time, multiplier: number): Time {
  if (!isNumeric(time)) return scaledSpecial(time, multiplier < 0);
  return timeAt(fraction(time.value * BigInt(multiplier), BigInt(time.timescale)), time.timescale, {
    wasRounded: wasRounded(time),
    epoch: time.epoch,
  });
}
export function multiplyByDouble(time: Time, multiplier: number): Time {
  if (Number.isNaN(multiplier)) return INVALID;
  if (!isNumeric(time)) return scaledSpecial(time, multiplier < 0);
  if (!Number.isFinite(multiplier))
    return time.value ? infinite(time.value < ZERO !== multiplier < 0) : INVALID;
  let scale = time.timescale;
  while (scale < FINE_TIMESCALE) scale += scale;
  const { numerator, denominator } = doubleFraction(multiplier);
  return timeAt(fraction(time.value * numerator, BigInt(time.timescale) * denominator), scale, {
    wasRounded: wasRounded(time),
    epoch: time.epoch,
  });
}
export function multiplyByRatio(time: Time, multiplier: number, by: number): Time {
  if (!isNumeric(time)) return scaledSpecial(time, multiplier < 0 !== by < 0);
  const numerator = time.value * BigInt(multiplier);
  if (!by) return numerator ? infinite(numerator < ZERO) : INVALID;
  return exactTime(fraction(numerator, BigInt(time.timescale) * BigInt(by)), time.timescale, {
    wasRounded: wasRounded(time),
    epoch: time.epoch,
  });
}
export function absoluteTime(time: Time): Time {
  if (infinitySign(time)) return infinite(false);
  if (!isNumeric(time) || time.value >= ZERO) return time;
  return timeAt(
    { numerator: absolute(time.value), denominator: BigInt(time.timescale) },
    time.timescale,
    { wasRounded: wasRounded(time), epoch: time.epoch },
  );
}

/** time * (to / from), for durations that are numeric and not zero. */
export function scaleBetween(time: Time, from: Time, to: Time): Time {
  if (!isNumeric(time) || !isNumeric(from) || !isNumeric(to)) return INVALID;
  const numerator = time.value * to.value * BigInt(from.timescale),
    denominator = BigInt(time.timescale) * BigInt(to.timescale) * from.value;
  if (!denominator) return INVALID;
  const common = divisor(numerator, denominator) || BigInt(1);
  return exactTime(
    fraction(numerator / common, denominator / common),
    commonScale(time.timescale, to.timescale),
    { wasRounded: wasRounded(time, from, to) },
  );
}
