import { CMTimeFlags } from "../../media/core-media-time";
import {
  add,
  compare,
  maximum,
  minimum,
  scaleBetween,
  subtract,
} from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";

/** A CMTimeRange. */
export interface Span {
  readonly start: Time;
  readonly duration: Time;
}
/** A piece of a track: which part of which media it shows, and when. */
export interface Part<Media> {
  /** Undefined where the track shows nothing. */
  readonly media: Media | undefined;
  /** The time of the media. It has no duration when one picture is held. */
  readonly from: Span;
  /** The time of the track. */
  readonly to: Span;
}
/** The parts of a track, one after the other. */
export type Timeline<Media> = readonly Part<Media>[];

const ZERO = 0n;
const ONE = 1n;

/** `value` ticks of a clock with `timescale` ticks in a second. */
export const ticks = (value: number, timescale: number): Time => ({
  value: BigInt(Math.round(value)),
  timescale,
  flags: CMTimeFlags.Valid,
  epoch: ZERO,
});
/** All of the time from zero on. */
export const WHOLE: Span = {
  start: ticks(0, 1),
  duration: { ...ticks(0, 1), flags: CMTimeFlags.Valid | CMTimeFlags.PositiveInfinity },
};
/** The whole ticks of a clock that have passed at `time`. */
export function ticksAt({ value, timescale }: Time, scale: number): number {
  if (timescale === scale) return Number(value);
  const scaled = value * BigInt(scale),
    divisor = BigInt(timescale),
    whole = scaled / divisor;
  return Number(scaled < ZERO && scaled % divisor ? whole - ONE : whole);
}
export const endOf = ({ start, duration }: Span): Time => add(start, duration);
export const durationOf = <Media>(timeline: Timeline<Media>): Time | undefined => {
  const last = timeline.at(-1);
  return last && endOf(last.to);
};
export const isEmpty = ({ duration }: Span): boolean => duration.value <= ZERO;

/** The time both spans cover, or undefined when that is nothing. */
export function intersection(left: Span, right: Span): Span | undefined {
  const start = maximum(left.start, right.start),
    end = minimum(endOf(left), endOf(right));
  return compare(start, end) < 0 ? { start, duration: subtract(end, start) } : undefined;
}
const sameLength = (left: Time, right: Time): boolean => compare(left, right) === 0;

/** The track time at which a part shows a time of its media. */
export function toTrack<Media>({ from, to }: Part<Media>, time: Time): Time {
  const passed = subtract(time, from.start);
  return add(
    to.start,
    sameLength(from.duration, to.duration)
      ? passed
      : scaleBetween(passed, from.duration, to.duration),
  );
}
/** The media time that a part shows at a time of the track. */
export function toMedia<Media>({ from, to }: Part<Media>, time: Time): Time {
  if (isEmpty(from)) return from.start;
  const passed = subtract(time, to.start);
  return add(
    from.start,
    sameLength(from.duration, to.duration)
      ? passed
      : scaleBetween(passed, to.duration, from.duration),
  );
}
/** The part of a timeline inside `span`, still at its place in the track. */
export function clip<Media>(timeline: Timeline<Media>, span: Span): Part<Media>[] {
  return timeline.flatMap((part) => {
    const to = intersection(part.to, span);
    if (!to) return [];
    const start = toMedia(part, to.start),
      held = isEmpty(part.from) || !part.media;
    const duration = held ? part.from.duration : subtract(toMedia(part, endOf(to)), start);
    return [{ media: part.media, from: { start: held ? part.from.start : start, duration }, to }];
  });
}
/** A clipped timeline moved so that `from` is shown at `to`, at a speed that fills the new span. */
export function place<Media>(timeline: Timeline<Media>, from: Span, to: Span): Part<Media>[] {
  const whole: Part<Media> = { media: undefined, from, to };
  return clip(timeline, from).map((part) => {
    const start = toTrack(whole, part.to.start),
      end = toTrack(whole, endOf(part.to));
    return { ...part, to: { start, duration: subtract(end, start) } };
  });
}
