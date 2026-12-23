import {
  dictionaryRange,
  dictionaryTime,
  TIME_KEYS,
  timeFields,
} from "../../media/time/dictionaries";
import { textEntries } from "../../media/objects/media-host";
import { pointerResult } from "../../objc/runtime-types";
import { structureMethod } from "../../uikit/host";
import type { ReadingContext } from "../reading/context";
import { SPAN_WORDS, spanArgument, timeArgument } from "../reading/guest-values";
import { TIME_RANGE_BYTES, TIME_WORDS, writeTime, writeTimeRange } from "../time";
import type { Span } from "../timeline/timeline";
import type { DeferredClasses } from "../../objc/deferred";

const CODER = "NSCoder";
const MAPPING = { Source: "source", Target: "target" } as const;

export const CodingClasses: DeferredClasses = {
  [CODER]: {
    instance: "encodeCMTime:forKey: encodeCMTimeRange:forKey: encodeCMTimeMapping:forKey:",
    structures: "decodeCMTimeForKey: decodeCMTimeRangeForKey: decodeCMTimeMappingForKey:",
  },
};

const rangeFields = ({ start, duration }: Span) => ({
  [TIME_KEYS._kCMTimeRangeStartKey]: timeFields(start),
  [TIME_KEYS._kCMTimeRangeDurationKey]: timeFields(duration),
});

/** Times in archives, kept as the dictionaries that CMTimeCopyAsDictionary makes. */
export function installTimeCoding({ host, maker }: ReadingContext): void {
  const media = maker.media.host;
  const encode = (self: number, fields: unknown, key: number) =>
    host.send(self, "encodeObject:forKey:", [media.foundation.property(fields), key]);
  const decode = async (self: number, key: number) =>
    pointerResult(await host.send(self, "decodeObjectForKey:", [key]));
  const method = (name: string, run: (self: number, args: (n: number) => number) => unknown) =>
    host.method(CODER, false, `encodeCM${name}:forKey:`, async (self, args) => {
      await run(self, args);
    });
  method("Time", (self, args) => encode(self, timeFields(timeArgument(args, 0)), args(TIME_WORDS)));
  method("TimeRange", (self, args) =>
    encode(self, rangeFields(spanArgument(args, 0)), args(SPAN_WORDS)),
  );
  method("TimeMapping", (self, args) => {
    const fields = {
      [MAPPING.Source]: rangeFields(spanArgument(args, 0)),
      [MAPPING.Target]: rangeFields(spanArgument(args, SPAN_WORDS)),
    };
    return encode(self, fields, args(SPAN_WORDS + SPAN_WORDS));
  });
  const reader = (
    name: string,
    write: (dictionary: number, destination: number) => Promise<void>,
  ) =>
    host.structure(
      CODER,
      false,
      `decodeCM${name}ForKey:`,
      structureMethod(async (self, args, destination) => {
        await write(await decode(self, args(0)), destination);
      }),
    );
  const writeRange = async (dictionary: number, destination: number) => {
    const { start, duration } = await dictionaryRange(media, dictionary);
    writeTimeRange(host, destination, start, duration);
  };
  reader("Time", async (dictionary, destination) =>
    writeTime(host, destination, await dictionaryTime(media, dictionary)),
  );
  reader("TimeRange", writeRange);
  reader("TimeMapping", async (dictionary, destination) => {
    const entries = textEntries(media, dictionary);
    await writeRange(entries.get(MAPPING.Source) ?? 0, destination);
    await writeRange(entries.get(MAPPING.Target) ?? 0, destination + TIME_RANGE_BYTES);
  });
}
