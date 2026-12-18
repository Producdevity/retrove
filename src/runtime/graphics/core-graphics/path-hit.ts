import type { Segment } from "./paths";

export type Point = readonly [number, number];
type Polygon = Point[];
/** Lines that stand in for each curved segment. */
const STEPS = 24;
const CUBIC = 3;
const HALF = 2;

export function cubic(from: Point, first: Point, second: Point, to: Point): Point[] {
  return Array.from({ length: STEPS }, (_, index): Point => {
    const t = (index + 1) / STEPS,
      u = 1 - t;
    const at = (axis: 0 | 1): number =>
      u ** CUBIC * from[axis] +
      CUBIC * u * u * t * first[axis] +
      CUBIC * u * t * t * second[axis] +
      t ** CUBIC * to[axis];
    return [at(0), at(1)];
  });
}
/** A quadratic curve raised to the cubic with the same shape. */
export function quadratic(from: Point, control: Point, to: Point): Point[] {
  const toward = (end: Point): Point => [
    end[0] + (HALF / CUBIC) * (control[0] - end[0]),
    end[1] + (HALF / CUBIC) * (control[1] - end[1]),
  ];
  return cubic(from, toward(from), toward(to), to);
}
/** The arc of `radius` tangent to the lines from-corner and corner-to. */
export function tangentArc(from: Point, corner: Point, to: Point, radius: number): Point[] {
  const ray = (end: Point): Point => {
    const x = end[0] - corner[0],
      y = end[1] - corner[1],
      length = Math.hypot(x, y);
    return length ? [x / length, y / length] : [0, 0];
  };
  const a = ray(from),
    b = ray(to);
  const half = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]))) / HALF;
  const bisector = Math.hypot(a[0] + b[0], a[1] + b[1]);
  if (!radius || !Math.sin(half) || !bisector) return [corner];
  const reach = radius / Math.tan(half),
    distance = radius / Math.sin(half) / bisector;
  const center: Point = [
    corner[0] + (a[0] + b[0]) * distance,
    corner[1] + (a[1] + b[1]) * distance,
  ];
  const angle = (side: Point): number =>
    Math.atan2(corner[1] + side[1] * reach - center[1], corner[0] + side[0] * reach - center[0]);
  const start = angle(a),
    turn = Math.PI * HALF,
    sweep = ((((angle(b) - start + Math.PI) % turn) + turn) % turn) - Math.PI;
  return Array.from({ length: STEPS + 1 }, (_, index): Point => {
    const at = start + (sweep * index) / STEPS;
    return [center[0] + radius * Math.cos(at), center[1] + radius * Math.sin(at)];
  });
}
function polygons(segments: readonly Segment[]): Polygon[] {
  const shapes: Polygon[] = [];
  let shape: Polygon = [];
  const begin = (at: Point): void => {
    shape = [at];
    shapes.push(shape);
  };
  for (const segment of segments) {
    const from = shape.at(-1);
    if (segment.op === "move") begin(segment.to);
    else if (!from) continue;
    else if (segment.op === "close") begin(shape[0] ?? from);
    else if (segment.op === "curve")
      shape.push(...cubic(from, segment.first, segment.second, segment.to));
    else if (segment.op === "quad") shape.push(...quadratic(from, segment.control, segment.to));
    else if (segment.op === "arcTo")
      shape.push(...tangentArc(from, segment.from, segment.to, segment.radius));
    else shape.push(segment.to);
  }
  return shapes;
}

/** Whether filling the path would paint the point; open subpaths close as a fill closes them. */
export function pathContains(segments: readonly Segment[], [x, y]: Point, evenOdd: boolean) {
  let crossings = 0,
    winding = 0;
  for (const shape of polygons(segments))
    shape.forEach((start, index) => {
      const end = shape[(index + 1) % shape.length] ?? start;
      if (start[1] <= y === end[1] <= y) return;
      const at = start[0] + ((y - start[1]) / (end[1] - start[1])) * (end[0] - start[0]);
      if (at <= x) return;
      crossings++;
      winding += end[1] > start[1] ? 1 : -1;
    });
  return evenOdd ? crossings % HALF === 1 : winding !== 0;
}
