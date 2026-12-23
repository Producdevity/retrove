import { secondsOfTime } from "../../media/core-media-time";
import { compare } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import { endOf } from "../timeline/timeline";
import type { Span } from "../timeline/timeline";

/** A change of some numbers over a span, which can be a single moment. */
export interface Ramp {
  readonly span: Span;
  readonly from: readonly number[];
  readonly to: readonly number[];
}

/** The ramp that has begun at a time; one that is over leaves its last values. */
export const rampAt = <Kind extends { readonly span: Span }>(
  ramps: readonly Kind[],
  time: Time,
): Kind | undefined =>
  ramps.findLast(
    ({ span }) =>
      compare(span.start, time) <= 0 && (!span.duration.value || compare(time, endOf(span)) <= 0),
  );

/** The values at a time. They hold until the next ramp; before the first one there are none. */
export function valuesAt(ramps: readonly Ramp[], time: Time): readonly number[] | undefined {
  const ramp = ramps
    .filter(({ span }) => compare(span.start, time) <= 0)
    .sort((left, right) => compare(left.span.start, right.span.start))
    .at(-1);
  if (!ramp) return undefined;
  const { span, from, to } = ramp;
  if (compare(time, endOf(span)) >= 0) return to;
  const passed = (secondsOfTime(time) - secondsOfTime(span.start)) / secondsOfTime(span.duration);
  return from.map((value, index) => value + ((to[index] ?? value) - value) * passed);
}
export const changes = ({ from, to }: Ramp): boolean =>
  from.some((value, index) => value !== to[index]);
