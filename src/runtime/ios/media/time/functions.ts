import type { Argument } from "../../libc/float-words";
import { f64, i64 } from "../../libc/float-words";
import { CMTimeFlags, TIME_BYTES, timeBytes } from "../core-media-time";
import {
  absoluteTime,
  add,
  compare,
  convertScale,
  maximum,
  minimum,
  multiply,
  multiplyByDouble,
  multiplyByRatio,
  subtract,
} from "./arithmetic";
import { describeRange, describeTime } from "./descriptions";
import {
  clamp,
  containsRange,
  containsTime,
  equalRanges,
  intersection,
  makeRange,
  mapDuration,
  mapTime,
  rangeBetween,
  rangeEnd,
  union,
} from "./ranges";
import type { TimeRange } from "./ranges";
import { INVALID } from "./rational";
import type { Time } from "./rational";

export type TimeFunction = (a: Argument) => number;
type WriteBytes = (address: number, bytes: Uint8Array) => void;

const Word = { Value: 0, Timescale: 2, Flags: 3, Epoch: 4 } as const;
/** Words that a CMTime and a CMTimeRange take in an argument list. */
export const TIME_WORDS = 6;
export const RANGE_WORDS = 12;
/** The words after the hidden result pointer, one CMTime after another. */
const First = 1;
const Second = First + TIME_WORDS;
const Third = Second + TIME_WORDS;

/** The CMTime that starts at argument word `first`. */
export const timeArgument = (a: Argument, first: number): Time => ({
  value: i64(a, first + Word.Value),
  timescale: a(first + Word.Timescale) | 0,
  flags: a(first + Word.Flags) >>> 0,
  epoch: i64(a, first + Word.Epoch),
});
export const rangeArgument = (a: Argument, first: number): TimeRange => ({
  start: timeArgument(a, first),
  duration: timeArgument(a, first + TIME_WORDS),
});
export function rangeBytes({ start, duration }: TimeRange): Uint8Array {
  const bytes = new Uint8Array(TIME_BYTES + TIME_BYTES);
  bytes.set(timeBytes(start));
  bytes.set(timeBytes(duration), TIME_BYTES);
  return bytes;
}

/** Functions that return a CMTime through the hidden result pointer. */
const returnsTime =
  (writeBytes: WriteBytes, make: (a: Argument) => Time): TimeFunction =>
  (a) => {
    // The arguments are read before the result is written, which may overlap them.
    writeBytes(a(0), timeBytes(make(a)));
    return a(0);
  };
const returnsRange =
  (writeBytes: WriteBytes, make: (a: Argument) => TimeRange): TimeFunction =>
  (a) => {
    writeBytes(a(0), rangeBytes(make(a)));
    return a(0);
  };

function arithmeticFunctions(writeBytes: WriteBytes): Record<string, TimeFunction> {
  const time = (make: (a: Argument) => Time) => returnsTime(writeBytes, make);
  const pair = (combine: (left: Time, right: Time) => Time) =>
    time((a) => combine(timeArgument(a, First), timeArgument(a, Second)));
  return {
    _CMTimeMakeWithEpoch: time((a) => {
      const timescale = a(First + Word.Timescale) | 0,
        epoch = i64(a, First + Word.Flags);
      return timescale > 0
        ? { value: i64(a, First), timescale, flags: CMTimeFlags.Valid, epoch }
        : INVALID;
    }),
    _CMTimeAdd: pair(add),
    _CMTimeSubtract: pair(subtract),
    _CMTimeMinimum: pair(minimum),
    _CMTimeMaximum: pair(maximum),
    _CMTimeAbsoluteValue: time((a) => absoluteTime(timeArgument(a, First))),
    _CMTimeConvertScale: time((a) =>
      convertScale(timeArgument(a, First), a(Second) | 0, a(Second + 1)),
    ),
    _CMTimeMultiply: time((a) => multiply(timeArgument(a, First), a(Second) | 0)),
    _CMTimeMultiplyByFloat64: time((a) => multiplyByDouble(timeArgument(a, First), f64(a, Second))),
    _CMTimeMultiplyByRatio: time((a) =>
      multiplyByRatio(timeArgument(a, First), a(Second) | 0, a(Second + 1) | 0),
    ),
    _CMTimeCompare: (a) => compare(timeArgument(a, 0), timeArgument(a, TIME_WORDS)),
  };
}

function rangeFunctions(writeBytes: WriteBytes): Record<string, TimeFunction> {
  const time = (make: (a: Argument) => Time) => returnsTime(writeBytes, make),
    range = (make: (a: Argument) => TimeRange) => returnsRange(writeBytes, make);
  const ranges = (combine: (left: TimeRange, right: TimeRange) => TimeRange) =>
    range((a) => combine(rangeArgument(a, First), rangeArgument(a, Third)));
  return {
    _CMTimeRangeMake: range((a) => makeRange(timeArgument(a, First), timeArgument(a, Second))),
    _CMTimeRangeFromTimeToTime: range((a) =>
      rangeBetween(timeArgument(a, First), timeArgument(a, Second)),
    ),
    _CMTimeRangeGetUnion: ranges(union),
    _CMTimeRangeGetIntersection: ranges(intersection),
    _CMTimeRangeGetEnd: time((a) => rangeEnd(rangeArgument(a, First))),
    _CMTimeRangeEqual: (a) =>
      Number(equalRanges(rangeArgument(a, 0), rangeArgument(a, RANGE_WORDS))),
    _CMTimeRangeContainsTime: (a) =>
      Number(containsTime(rangeArgument(a, 0), timeArgument(a, RANGE_WORDS))),
    _CMTimeRangeContainsTimeRange: (a) =>
      Number(containsRange(rangeArgument(a, 0), rangeArgument(a, RANGE_WORDS))),
    _CMTimeClampToRange: time((a) => clamp(timeArgument(a, First), rangeArgument(a, Second))),
    _CMTimeMapTimeFromRangeToRange: time((a) =>
      mapTime(
        timeArgument(a, First),
        rangeArgument(a, Second),
        rangeArgument(a, Second + RANGE_WORDS),
      ),
    ),
    _CMTimeMapDurationFromRangeToRange: time((a) =>
      mapDuration(
        timeArgument(a, First),
        rangeArgument(a, Second),
        rangeArgument(a, Second + RANGE_WORDS),
      ),
    ),
  };
}

/** The CMTime and CMTimeRange functions that need no objects; `log` receives what Show prints. */
export const timeFunctions = (
  writeBytes: WriteBytes,
  log: (text: string) => void,
): Record<string, (a: Argument) => number | void> => ({
  ...arithmeticFunctions(writeBytes),
  ...rangeFunctions(writeBytes),
  _CMTimeShow: (a) => log(describeTime(timeArgument(a, 0))),
  _CMTimeRangeShow: (a) => log(describeRange(rangeArgument(a, 0))),
});
