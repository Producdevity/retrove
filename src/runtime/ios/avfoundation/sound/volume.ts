import { secondsOfTime } from "../../media/core-media-time";
import type { Span } from "../timeline/timeline";

/** A change of volume over a span, which can be a single moment. */
export interface VolumeRamp {
  readonly span: Span;
  readonly from: number;
  readonly to: number;
}
interface Slope {
  readonly start: number;
  readonly end: number;
  readonly from: number;
  readonly to: number;
}
const FULL = 1;

/** The volume of a track over time, from the ramps of an audio mix. */
export class VolumeCurve {
  readonly #slopes: readonly Slope[];
  constructor(ramps: readonly VolumeRamp[] = []) {
    this.#slopes = ramps
      .map(({ span, from, to }) => {
        const start = secondsOfTime(span.start);
        return { start, end: start + Math.max(0, secondsOfTime(span.duration)), from, to };
      })
      .sort((left, right) => left.start - right.start);
  }
  /** Whether the volume is full at every time. */
  get plain(): boolean {
    return this.#slopes.every(({ from, to }) => from === FULL && to === FULL);
  }
  /** The one volume at every time, or undefined when it changes. */
  get constant(): number | undefined {
    const [first] = this.#slopes;
    if (!first) return FULL;
    const { start, from: volume } = first,
      same = this.#slopes.every(({ from, to }) => from === volume && to === volume);
    return same && (start <= 0 || volume === FULL) ? volume : undefined;
  }
  /** A volume holds until the next one is set; before the first it is full. */
  at(seconds: number): number {
    const slope = this.#slopes.findLast(({ start }) => start <= seconds);
    if (!slope) return FULL;
    const { start, end, from, to } = slope;
    return seconds >= end ? to : from + ((to - from) * (seconds - start)) / (end - start);
  }
}
