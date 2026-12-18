import type { Polyline } from "../../../graphics/core-graphics/path-flatten";
import type { Point } from "../../../graphics/core-graphics/paths";

const distance = ([ax, ay]: Point, [bx, by]: Point): number => Math.hypot(bx - ax, by - ay);
const between = ([ax, ay]: Point, [bx, by]: Point, along: number): Point => [
  ax + (bx - ax) * along,
  ay + (by - ay) * along,
];
const outline = ({ points, closed }: Polyline): Point[] => {
  const [first] = points;
  return closed && first ? [...points, first] : points;
};
const lengthOf = (points: readonly Point[]): number =>
  points.reduce(
    (sum, point, index) => sum + (index ? distance(points[index - 1] ?? point, point) : 0),
    0,
  );

/** The part of `points` between `from` and `to` units along it. */
function section(points: readonly Point[], from: number, to: number): Point[] {
  const kept: Point[] = [];
  let walked = 0;
  for (let index = 1; index < points.length; index++) {
    const [a, b] = [points[index - 1], points[index]];
    if (!a || !b) continue;
    const size = distance(a, b);
    if (size > 0 && walked + size > from && walked < to) {
      const first = between(a, b, Math.max(from - walked, 0) / size);
      if (!kept.length) kept.push(first);
      kept.push(between(a, b, Math.min(to - walked, size) / size));
    }
    walked += size;
  }
  return kept;
}

/** The subpaths cut to the fraction of the whole path's length from `start` to `end`. */
export function trimPolylines(lines: readonly Polyline[], start: number, end: number): Polyline[] {
  const lengths = lines.map((line) => lengthOf(outline(line)));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const from = Math.max(0, start) * total,
    to = Math.min(1, end) * total;
  const trimmed: Polyline[] = [];
  let offset = 0;
  lines.forEach((line, index) => {
    const length = lengths[index] ?? 0;
    const [low, high] = [Math.max(from - offset, 0), Math.min(to - offset, length)];
    offset += length;
    if (length <= 0 || high <= low) return;
    if (low <= 0 && high >= length) trimmed.push(line);
    else trimmed.push({ points: section(outline(line), low, high), closed: false });
  });
  return trimmed;
}
