import { ease, type Curve } from "./timing-functions";

const AUTOREVERSE_FACTOR = 2;

export interface Schedule {
  readonly duration: number;
  readonly speed: number;
  readonly repeatCount: number;
  readonly autoreverses: boolean;
  readonly curve: Curve;
}
/** Seconds until the animation ends; infinite when it repeats forever or is paused. */
export function activeDuration(schedule: Schedule): number {
  const { duration, speed, repeatCount, autoreverses } = schedule;
  if (!(speed > 0)) return Infinity;
  return (duration * (repeatCount || 1) * (autoreverses ? AUTOREVERSE_FACTOR : 1)) / speed;
}
/** Seconds into the animation's own timeline at `elapsed` seconds, held at the end. */
export function localTime(schedule: Schedule, elapsed: number): number {
  const { duration, speed, autoreverses } = schedule;
  const end = activeDuration(schedule);
  const time = Math.max(0, Math.min(elapsed, end)) * Math.max(0, speed);
  const period = duration * (autoreverses ? AUTOREVERSE_FACTOR : 1);
  let position = time % period;
  // The end of a whole cycle is that cycle's last position, not the next one's first.
  if (elapsed >= end && position === 0) position = period;
  return position > duration ? period - position : position;
}
/** Eased progress from 0 to 1 at `elapsed` seconds, held at the final position after the end. */
export function progressAt(schedule: Schedule, elapsed: number): number {
  return ease(schedule.curve, localTime(schedule, elapsed) / schedule.duration);
}
/** The value between `frames` at `progress`, with evenly spaced key times unless given. */
export function interpolate(
  frames: readonly number[],
  times: readonly number[],
  progress: number,
): number {
  const last = frames.length - 1;
  const first = frames[0] ?? 0;
  if (last < 1) return first;
  const at = (index: number): number =>
    times.length === frames.length ? (times[index] ?? 0) : index / last;
  let index = 0;
  while (index < last - 1 && at(index + 1) <= progress) index++;
  const start = at(index),
    span = at(index + 1) - start;
  const part = span > 0 ? Math.max(0, Math.min(1, (progress - start) / span)) : 1;
  const from = frames[index] ?? first,
    to = frames[index + 1] ?? from;
  return from + (to - from) * part;
}
/** Pictures do not blend: each is shown for its share of the animation. */
export function pictureAt(
  frames: readonly number[],
  times: readonly number[],
  progress: number,
): number {
  const last = frames.length - 1;
  if (times.length < frames.length)
    return frames[Math.min(last, Math.floor(progress * frames.length))] ?? 0;
  let index = 0;
  while (index < last && (times[index + 1] ?? 1) <= progress) index++;
  return frames[index] ?? 0;
}
