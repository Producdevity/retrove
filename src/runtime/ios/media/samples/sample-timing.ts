import type { MediaHost } from "../objects/media-host";
import { TIME_BYTES, timeBytes } from "../core-media-time";
import { add, isValid, minimum, multiply } from "../time/arithmetic";
import { TIME_WORDS, timeArgument } from "../time/functions";
import { INVALID } from "../time/rational";
import type { Time } from "../time/rational";
import { WORD_BYTES } from "../../abi/scalars";

const DECODE_WORD = TIME_WORDS + TIME_WORDS;
const DECODE_AT = TIME_BYTES + TIME_BYTES;
export const TIMING_BYTES = DECODE_AT + TIME_BYTES;

/** CMSampleTimingInfo. */
export interface Timing {
  readonly duration: Time;
  readonly presentation: Time;
  readonly decode: Time;
}
/** The timing of a number of samples: nothing, one entry for all of them, or one entry each. */
export interface TimedSamples {
  readonly count: number;
  readonly timings: readonly Timing[];
}

export function readTimings(host: MediaHost, address: number, count: number): Timing[] {
  return Array.from({ length: count }, (_, index) => {
    const word = (at: number) => host.read(address + index * TIMING_BYTES + at * WORD_BYTES);
    return {
      duration: timeArgument(word, 0),
      presentation: timeArgument(word, TIME_WORDS),
      decode: timeArgument(word, DECODE_WORD),
    };
  });
}
export function writeTiming(host: MediaHost, address: number, timing: Timing): void {
  host.cpu.write(address, timeBytes(timing.duration));
  host.cpu.write(address + TIME_BYTES, timeBytes(timing.presentation));
  host.cpu.write(address + DECODE_AT, timeBytes(timing.decode));
}

/** The timing of one sample; a single entry puts each sample behind the one before it. */
export function timingAt({ count, timings }: TimedSamples, index: number): Timing | undefined {
  const [first] = timings;
  if (!first || (timings.length === count && count > 1)) return timings[index];
  const elapsed = multiply(first.duration, index);
  const later = (time: Time) => (index && isValid(time) ? add(time, elapsed) : time);
  return { ...first, presentation: later(first.presentation), decode: later(first.decode) };
}
export function timingsOf(samples: TimedSamples, start: number, count: number): Timing[] {
  const { timings } = samples,
    shared = timings.length === 1;
  return Array.from({ length: shared ? 1 : timings.length && count }, (_, index) =>
    timingAt(samples, start + index),
  ).filter((timing) => timing !== undefined);
}
export function totalDuration({ count, timings }: TimedSamples): Time {
  const [first, ...others] = timings;
  if (!first) return INVALID;
  if (!others.length) return multiply(first.duration, count);
  return others.reduce((total, { duration }) => add(total, duration), first.duration);
}
export const earliestPresentation = ({ timings }: TimedSamples): Time =>
  timings
    .map(({ presentation }) => presentation)
    .reduce((left, right) => minimum(left, right), timings[0]?.presentation ?? INVALID);
