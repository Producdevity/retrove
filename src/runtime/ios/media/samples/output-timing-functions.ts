import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { MediaHost } from "../objects/media-host";
import { add, compare, isValid, maximum, minimum, subtract } from "../time/arithmetic";
import { ZERO_TIME } from "../time/rational";
import type { Time } from "../time/rational";
import { stretched } from "./output-times";
import type { OutputEffects, OutputTimes } from "./output-times";
import { fill } from "./query-functions";
import { SampleStatus } from "./sample-buffers";
import type { SampleBuffer, SampleBuffers } from "./sample-buffers";
import {
  earliestPresentation,
  TIMING_BYTES,
  timingAt,
  totalDuration,
  writeTiming,
} from "./sample-timing";
import type { Timing } from "./sample-timing";

/** The timing of each sample as it is shown: trimmed, stretched, and reversed. */
export function outputTimings(
  buffer: SampleBuffer,
  effects: OutputEffects,
  shownFrom: Time,
): Timing[] {
  const start = add(earliestPresentation(buffer), effects.trimmedStart),
    end = subtract(add(earliestPresentation(buffer), totalDuration(buffer)), effects.trimmedEnd);
  const isTrimmed = [effects.trimmedStart, effects.trimmedEnd].some(
      (time) => compare(time, ZERO_TIME) !== 0,
    ),
    shared = buffer.timings.length === 1 && !isTrimmed && !effects.reversed;
  return Array.from({ length: shared ? 1 : buffer.count }, (_, index): Timing[] => {
    const timing = timingAt(buffer, index);
    if (!timing) return [];
    const { presentation, decode, duration } = timing,
      from = maximum(presentation, start),
      to = minimum(add(presentation, duration), end),
      kept = compare(to, from) > 0 ? subtract(to, from) : ZERO_TIME,
      wait = effects.reversed
        ? subtract(end, maximum(to, start))
        : subtract(minimum(from, end), start),
      shown = add(shownFrom, stretched(wait, effects));
    return [
      {
        duration: stretched(isTrimmed ? kept : duration, effects),
        presentation: shown,
        decode: isValid(decode)
          ? add(shown, stretched(subtract(decode, presentation), effects))
          : decode,
      },
    ];
  }).flat();
}

export const outputTimingFunctions = (
  host: MediaHost,
  samples: SampleBuffers,
  output: OutputTimes,
): Record<string, CoreFoundationFunction> => ({
  _CMSampleBufferGetOutputSampleTimingInfoArray: async (a) => {
    const words = [a(0), a(1), a(Argument.Third), a(Argument.Fourth)],
      [pointer = 0] = words,
      buffer = samples.get(pointer);
    if (!buffer) return samples.absence(pointer);
    if (!buffer.timings.length) return SampleStatus.BufferHasNoSampleTimingInfo;
    const timings = outputTimings(
      buffer,
      await output.effects(pointer),
      await output.presentation(pointer),
    );
    return fill(
      host,
      (index) => words[index] ?? 0,
      timings.length,
      (array) =>
        timings.forEach((timing, index) => writeTiming(host, array + index * TIMING_BYTES, timing)),
    );
  },
});
