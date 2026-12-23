import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { timeBytes } from "../core-media-time";
import { ownedProperty, textEntries, wideNumber } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { describeRange, describeTime } from "./descriptions";
import { RANGE_WORDS, rangeArgument, rangeBytes, TIME_WORDS, timeArgument } from "./functions";
import { INVALID_RANGE } from "./ranges";
import type { TimeRange } from "./ranges";
import { INVALID } from "./rational";
import type { Time } from "./rational";

/** The CFString constants that name the fields of a time dictionary. */
export const TIME_KEYS = {
  _kCMTimeValueKey: "value",
  _kCMTimeScaleKey: "timescale",
  _kCMTimeEpochKey: "epoch",
  _kCMTimeFlagsKey: "flags",
  _kCMTimeRangeStartKey: "start",
  _kCMTimeRangeDurationKey: "duration",
} as const;

/** The fields of a CMTimeCopyAsDictionary dictionary. */
export const timeFields = ({ value, timescale, epoch, flags }: Time) => ({
  value,
  timescale,
  epoch,
  flags,
});

/** The time a CMTimeCopyAsDictionary dictionary holds, invalid when a field is missing. */
export async function dictionaryTime(host: MediaHost, dictionary: number): Promise<Time> {
  const entries = textEntries(host, dictionary),
    field = (key: string) => wideNumber(host, entries.get(key));
  const value = await field(TIME_KEYS._kCMTimeValueKey),
    timescale = await field(TIME_KEYS._kCMTimeScaleKey),
    epoch = await field(TIME_KEYS._kCMTimeEpochKey),
    flags = await field(TIME_KEYS._kCMTimeFlagsKey);
  if (value === undefined || timescale === undefined || epoch === undefined || flags === undefined)
    return INVALID;
  return { value, timescale: Number(timescale) | 0, epoch, flags: Number(flags) >>> 0 };
}
export async function dictionaryRange(host: MediaHost, dictionary: number): Promise<TimeRange> {
  const entries = textEntries(host, dictionary),
    start = entries.get(TIME_KEYS._kCMTimeRangeStartKey),
    duration = entries.get(TIME_KEYS._kCMTimeRangeDurationKey);
  return start && duration
    ? {
        start: await dictionaryTime(host, start),
        duration: await dictionaryTime(host, duration),
      }
    : INVALID_RANGE;
}

/** Conversions of times and ranges to and from CoreFoundation objects. */
export function timeObjectFunctions(host: MediaHost): Record<string, CoreFoundationFunction> {
  const text = (allocator: number, value: string) =>
    allocatorDenied(host, allocator) ? 0 : host.makeString(value);
  const copy = (allocator: number, value: unknown) =>
    allocatorDenied(host, allocator) ? 0 : ownedProperty(host, value);
  return {
    _CMTimeCopyAsDictionary: (a) => copy(a(TIME_WORDS), timeFields(timeArgument(a, 0))),
    _CMTimeMakeFromDictionary: async (a) => {
      host.cpu.write(a(0), timeBytes(await dictionaryTime(host, a(1))));
      return a(0);
    },
    _CMTimeCopyDescription: (a) => text(a(0), describeTime(timeArgument(a, 1))),
    _CMTimeRangeCopyAsDictionary: (a) => {
      const { start, duration } = rangeArgument(a, 0);
      return copy(a(RANGE_WORDS), { start: timeFields(start), duration: timeFields(duration) });
    },
    _CMTimeRangeMakeFromDictionary: async (a) => {
      host.cpu.write(a(0), rangeBytes(await dictionaryRange(host, a(1))));
      return a(0);
    },
    _CMTimeRangeCopyDescription: (a) => text(a(0), describeRange(rangeArgument(a, 1))),
  };
}
