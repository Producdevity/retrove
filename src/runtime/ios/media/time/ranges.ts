import {
  add,
  compare,
  infinitySign,
  isNumeric,
  isValid,
  maximum,
  minimum,
  scaleBetween,
  subtract,
} from "./arithmetic";
import { INVALID, ZERO_TIME } from "./rational";
import type { Time } from "./rational";

const ZERO = 0n;

/** CMTimeRange. */
export interface TimeRange {
  readonly start: Time;
  readonly duration: Time;
}
export const INVALID_RANGE: TimeRange = { start: INVALID, duration: INVALID };
const ZERO_RANGE: TimeRange = { start: ZERO_TIME, duration: ZERO_TIME };

/** CMTIMERANGE_IS_VALID. */
export const isValidRange = ({ start, duration }: TimeRange): boolean =>
  isValid(start) && isValid(duration) && duration.epoch === ZERO && duration.value >= ZERO;
const isEmpty = (range: TimeRange): boolean =>
  isValidRange(range) && compare(range.duration, ZERO_TIME) === 0;

export const makeRange = (start: Time, duration: Time): TimeRange =>
  duration.epoch === ZERO ? { start, duration } : INVALID_RANGE;
export const rangeBetween = (start: Time, end: Time): TimeRange =>
  makeRange(start, subtract(end, start));
export const rangeEnd = ({ start, duration }: TimeRange): Time => add(start, duration);

export function union(left: TimeRange, right: TimeRange): TimeRange {
  if (!isValidRange(left) || !isValidRange(right)) return INVALID_RANGE;
  return rangeBetween(minimum(left.start, right.start), maximum(rangeEnd(left), rangeEnd(right)));
}
export function intersection(left: TimeRange, right: TimeRange): TimeRange {
  if (!isValidRange(left) || !isValidRange(right)) return ZERO_RANGE;
  const start = maximum(left.start, right.start),
    end = minimum(rangeEnd(left), rangeEnd(right));
  return compare(start, end) < 0 ? rangeBetween(start, end) : ZERO_RANGE;
}
export const equalRanges = (left: TimeRange, right: TimeRange): boolean =>
  compare(left.start, right.start) === 0 && compare(left.duration, right.duration) === 0;
export const containsTime = (range: TimeRange, time: Time): boolean =>
  isValidRange(range) &&
  isValid(time) &&
  compare(range.start, time) <= 0 &&
  compare(time, rangeEnd(range)) < 0;
export const containsRange = (outer: TimeRange, inner: TimeRange): boolean =>
  isValidRange(inner) &&
  containsTime(outer, inner.start) &&
  compare(rangeEnd(inner), rangeEnd(outer)) <= 0;

export function clamp(time: Time, range: TimeRange): Time {
  if (!isValid(time) || !isValidRange(range) || isEmpty(range)) return INVALID;
  if (!isNumeric(time) && !infinitySign(time)) return time;
  return minimum(maximum(time, range.start), rangeEnd(range));
}

const bothEndless = (from: TimeRange, to: TimeRange): boolean =>
  infinitySign(from.duration) > 0 && infinitySign(to.duration) > 0;

export function mapDuration(duration: Time, from: TimeRange, to: TimeRange): Time {
  if (!isValidRange(from) || !isValidRange(to) || isEmpty(from) || isEmpty(to)) return INVALID;
  if (!isNumeric(duration)) return duration;
  if (duration.epoch !== ZERO) return INVALID;
  return bothEndless(from, to) ? duration : scaleBetween(duration, from.duration, to.duration);
}
export function mapTime(time: Time, from: TimeRange, to: TimeRange): Time {
  if (!isValidRange(from) || !isValidRange(to) || isEmpty(from) || isEmpty(to)) return INVALID;
  if (!isNumeric(time)) return time;
  if (time.epoch !== from.start.epoch) return INVALID;
  return add(mapDuration(subtract(time, from.start), from, to), to.start);
}
