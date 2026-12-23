import { add, compare, subtract } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import { clip, durationOf, endOf, isEmpty, place, ticks } from "./timeline";
import type { Part, Span, Timeline } from "./timeline";

const ZERO = ticks(0, 1);
const from = (start: Time, end: Time): Span => ({ start, duration: subtract(end, start) });
const lengthOf = <Media>(timeline: Timeline<Media>): Time => durationOf(timeline) ?? ZERO;
const before = <Media>(timeline: Timeline<Media>, time: Time) => clip(timeline, from(ZERO, time));
const after = <Media>(timeline: Timeline<Media>, time: Time) =>
  clip(timeline, from(time, lengthOf(timeline)));
const moved = <Media>(timeline: Timeline<Media>, by: Time): Part<Media>[] =>
  timeline.map((part) => ({ ...part, to: { ...part.to, start: add(part.to.start, by) } }));
const nothing = (span: Span) => ({ media: undefined, from: span, to: span });

/** Joins empty parts and drops those at the end, which a track never keeps. */
function tidied<Media>(timeline: Timeline<Media>): Part<Media>[] {
  const parts: Part<Media>[] = [];
  for (const part of timeline) {
    if (isEmpty(part.to)) continue;
    const last = parts.at(-1);
    if (last && !last.media && !part.media)
      parts[parts.length - 1] = nothing(from(last.to.start, endOf(part.to)));
    else parts.push(part);
  }
  if (parts.at(-1)?.media === undefined) parts.pop();
  return parts;
}

/** Puts parts, which start at zero, at a time and moves what is after it. */
export function insertParts<Media>(
  timeline: Timeline<Media>,
  parts: Timeline<Media>,
  at: Time,
  length: Time,
): Part<Media>[] {
  const end = lengthOf(timeline),
    gap = compare(end, at) < 0 ? [nothing(from(end, at))] : [];
  return tidied([
    ...before(timeline, at),
    ...gap,
    ...moved(parts, at),
    ...moved(after(timeline, at), length),
  ]);
}
export function insertEmpty<Media>(timeline: Timeline<Media>, span: Span): Part<Media>[] {
  if (compare(lengthOf(timeline), span.start) <= 0) return [...timeline];
  const empty = nothing({ start: ZERO, duration: span.duration });
  return insertParts(timeline, [empty], span.start, span.duration);
}
export function removeSpan<Media>(timeline: Timeline<Media>, span: Span): Part<Media>[] {
  const back = subtract(ZERO, span.duration);
  return tidied([...before(timeline, span.start), ...moved(after(timeline, endOf(span)), back)]);
}
/** Makes a span last longer or shorter by changing its speed. */
export function scaleSpan<Media>(
  timeline: Timeline<Media>,
  span: Span,
  duration: Time,
): Part<Media>[] {
  return tidied([
    ...before(timeline, span.start),
    ...place(timeline, span, { start: span.start, duration }),
    ...moved(after(timeline, endOf(span)), subtract(duration, span.duration)),
  ]);
}
