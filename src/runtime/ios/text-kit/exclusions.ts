import { flattenPath } from "../../graphics/core-graphics/path-flatten";
import type { Segment } from "../../graphics/core-graphics/paths";

/** The edges of a path that text goes around, as pairs of points. */
export type Exclusion = ReadonlyArray<readonly [number, number, number, number]>;

export function exclusionEdges(segments: readonly Segment[]): Exclusion {
  return flattenPath(segments).flatMap(({ points }) =>
    points.map((point, index) => {
      const [toX, toY] = points[(index + 1) % points.length] ?? point;
      return [point[0], point[1], toX, toY] as const;
    }),
  );
}
/** The left and right ends of a path between two heights. */
function extent(edges: Exclusion, top: number, bottom: number): [number, number] | undefined {
  let left = Infinity,
    right = -Infinity;
  for (const [x, y, toX, toY] of edges) {
    if (Math.max(y, toY) <= top || Math.min(y, toY) >= bottom) continue;
    const at = (height: number) =>
      y === toY
        ? x
        : x +
          ((Math.min(Math.max(height, Math.min(y, toY)), Math.max(y, toY)) - y) * (toX - x)) /
            (toY - y);
    for (const value of [at(top), at(bottom)]) {
      left = Math.min(left, value);
      right = Math.max(right, value);
    }
  }
  return left < right ? [left, right] : undefined;
}
/** The stretches of `[left, right]` between two heights that no path reaches into. */
export function exclusionSpans(
  shapes: readonly Exclusion[],
  left: number,
  right: number,
  top: number,
  bottom: number,
): Array<readonly [number, number]> {
  const taken = shapes
    .flatMap((edges) => {
      const found = extent(edges, top, bottom);
      return found ? [found] : [];
    })
    .toSorted((first, second) => first[0] - second[0]);
  const free: Array<readonly [number, number]> = [];
  let from = left;
  for (const [start, end] of taken) {
    if (start > from) free.push([from, Math.min(start, right)]);
    from = Math.max(from, end);
  }
  if (from < right) free.push([from, right]);
  return free.filter(([start, end]) => end > start);
}
