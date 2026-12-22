import { InterpolationMode, RepeatMode } from "../constants";

/** A value at a time: one number, or the four components of a color. */
export interface Keyframe {
  time: number;
  /** The retained NSNumber or UIColor. */
  value: number;
  numbers: readonly number[];
}

/** Hermite interpolation with tangents along the neighbouring keyframes, as in Catmull-Rom. */
function spline(
  before: number,
  from: number,
  to: number,
  after: number,
  [t0, t1, t2, t3]: readonly [number, number, number, number],
  share: number,
): number {
  const span = t2 - t1;
  const slope = (low: number, high: number, start: number, end: number) =>
    end > start ? ((high - low) / (end - start)) * span : 0;
  const leaving = slope(before, to, t0, t2),
    arriving = slope(from, after, t1, t3);
  const a = from + from - to - to + leaving + arriving,
    b = to + to + to - from - from - from - leaving - leaving - arriving;
  return ((a * share + b) * share + leaving) * share + from;
}

/** The keyframes behind an SKKeyframeSequence. */
export class Keyframes {
  readonly frames: Keyframe[] = [];
  interpolation: number = InterpolationMode.Linear;
  repeat: number = RepeatMode.Clamp;

  /** Writes the value at `time` into `into`; returns whether there is one. */
  sample(time: number, into: number[]): boolean {
    const { frames } = this,
      last = frames.at(-1);
    if (!last) return false;
    const at = this.repeat === RepeatMode.Loop && last.time > 0 ? time % last.time : time;
    let next = frames.findIndex((frame) => frame.time > at);
    if (next < 0) next = frames.length;
    const from = frames[next - 1] ?? frames[0] ?? last,
      to = frames[next] ?? last;
    const span = to.time - from.time,
      share = span > 0 ? Math.min(1, Math.max(0, (at - from.time) / span)) : 0;
    for (let index = 0; index < from.numbers.length; index++)
      into[index] = this.#between(from, to, next, index, share);
    return true;
  }
  #between(from: Keyframe, to: Keyframe, next: number, index: number, share: number): number {
    const low = from.numbers[index] ?? 0,
      high = to.numbers[index] ?? low;
    switch (this.interpolation) {
      case InterpolationMode.Step:
        return low;
      case InterpolationMode.Spline: {
        const before = this.frames[next - 1 - 1] ?? from,
          after = this.frames[next + 1] ?? to;
        return spline(
          before.numbers[index] ?? low,
          low,
          high,
          after.numbers[index] ?? high,
          [before.time, from.time, to.time, after.time],
          share,
        );
      }
      default:
        return low + (high - low) * share;
    }
  }
}
