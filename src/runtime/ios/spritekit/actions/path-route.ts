import { flattenPath } from "../../../graphics/core-graphics/path-flatten";
import type { Segment } from "../../../graphics/core-graphics/paths";

/** A path as a polyline that is walked at a constant speed. */
export class Route {
  readonly length: number;
  readonly #points: (readonly [number, number])[] = [];
  /** The distance from the start to each point. */
  readonly #distances: number[] = [];
  x = 0;
  y = 0;
  angle = 0;

  constructor(segments: readonly Segment[], backwards: boolean) {
    const points = flattenPath(segments).flatMap(({ points: line, closed }) => {
      const [first] = line;
      return closed && first ? [...line, first] : line;
    });
    if (backwards) points.reverse();
    let total = 0;
    for (const point of points) {
      const last = this.#points.at(-1);
      const step = last ? Math.hypot(point[0] - last[0], point[1] - last[1]) : 0;
      if (last && step === 0) continue;
      this.#points.push(point);
      this.#distances.push((total += step));
    }
    this.length = total;
  }
  /** Moves `x`, `y` and `angle` to the point at `ratio` of the length. */
  seek(ratio: number): void {
    const wanted = ratio * this.length;
    let low = 1,
      high = this.#points.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((this.#distances[middle] ?? 0) < wanted) low = middle + 1;
      else high = middle;
    }
    const to = this.#points[low] ?? this.#points[0],
      from = this.#points[low - 1] ?? to;
    if (!to || !from) return;
    const start = this.#distances[low - 1] ?? 0,
      span = (this.#distances[low] ?? start) - start;
    const part = span > 0 ? (wanted - start) / span : 0;
    this.x = from[0] + (to[0] - from[0]) * part;
    this.y = from[1] + (to[1] - from[1]) * part;
    if (to !== from) this.angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  }
}
