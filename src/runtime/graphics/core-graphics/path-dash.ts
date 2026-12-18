import type { Polyline } from "./path-flatten";
import type { Point } from "./path-hit";

const EPSILON = 1e-9;
const PAIR = 2;

/** Whether a dash pattern paints anything and has no negative length, as Quartz requires. */
export function validDash(lengths: readonly number[]): boolean {
  return (
    lengths.length > 0 &&
    lengths.every((length) => length >= 0 && Number.isFinite(length)) &&
    lengths.reduce((sum, length) => sum + length, 0) > 0
  );
}

/** Where the pattern stands after `phase` units: the entry it is in and what is left of it. */
function startOfPattern(lengths: readonly number[], phase: number) {
  const total =
    lengths.reduce((sum, length) => sum + length, 0) * (lengths.length % PAIR ? PAIR : 1);
  let remaining = ((phase % total) + total) % total;
  let index = 0;
  for (;;) {
    const length = lengths[index % lengths.length] ?? 0;
    if (remaining < length || (!length && !remaining)) break;
    remaining -= length;
    index++;
  }
  return { index, left: (lengths[index % lengths.length] ?? 0) - remaining };
}

const lerp = (from: Point, to: Point, t: number): Point => [
  from[0] + (to[0] - from[0]) * t,
  from[1] + (to[1] - from[1]) * t,
];

/** One dashed polyline: the pattern starts again at the first point of every subpath. */
function dashLine(
  { points, closed }: Polyline,
  lengths: readonly number[],
  phase: number,
): Polyline[] {
  const path = closed && points[0] ? [...points, points[0]] : points;
  let { index, left } = startOfPattern(lengths, phase);
  const dashes: Point[][] = [];
  const startedOn = index % PAIR === 0;
  let current: Point[] | undefined = startedOn ? [path[0] ?? [0, 0]] : undefined;
  if (current) dashes.push(current);
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1] ?? [0, 0],
      to = path[i] ?? from;
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    let used = 0;
    while (length - used > left + EPSILON) {
      used += left;
      const at = lerp(from, to, used / length);
      if (current) {
        current.push(at);
        current = undefined;
      } else {
        current = [at];
        dashes.push(current);
      }
      index++;
      left = lengths[index % lengths.length] ?? 0;
    }
    left -= length - used;
    current?.push(to);
  }
  const [head] = dashes;
  if (closed && startedOn && current && head && current !== head) {
    head.splice(0, 0, ...current.slice(0, -1));
    dashes.pop();
  }
  return dashes.filter((dash) => dash.length > 1).map((dash) => ({ points: dash, closed: false }));
}

/** The dashes of every polyline, `phase` units into the pattern. */
export function dashPolylines(
  lines: readonly Polyline[],
  lengths: readonly number[],
  phase: number,
): Polyline[] {
  return validDash(lengths) ? lines.flatMap((line) => dashLine(line, lengths, phase)) : [...lines];
}
