import type { Polyline } from "./path-flatten";
import type { Point } from "./path-hit";
import type { Segment } from "./paths";

export type LineCap = "butt" | "round" | "square";
export type LineJoin = "miter" | "round" | "bevel";
export interface StrokeStyle {
  readonly width: number;
  readonly cap: LineCap;
  readonly join: LineJoin;
  readonly miterLimit: number;
}
type Polygon = Point[];
/** Points around a round cap or join. */
const ROUND_STEPS = 32;
const HALF = 2;
const FULL_TURN = Math.PI * HALF;
const EPSILON = 1e-9;

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
const scale = (a: Point, factor: number): Point => [a[0] * factor, a[1] * factor];
const cross = (a: Point, b: Point): number => a[0] * b[1] - a[1] * b[0];
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1];
/** A normal to `direction` of length `length`, on its left. */
const leftOf = (direction: Point, length: number): Point =>
  scale([-direction[1], direction[0]], length);

function area(polygon: Polygon): number {
  return polygon.reduce((sum, point, index) => {
    const next = polygon[(index + 1) % polygon.length] ?? point;
    return sum + cross(point, next);
  }, 0);
}
/** Every piece winds the same way so a non-zero fill covers their union. */
const oriented = (polygon: Polygon): Polygon =>
  area(polygon) < 0 ? polygon.toReversed() : polygon;

function disc(center: Point, radius: number): Polygon {
  return Array.from({ length: ROUND_STEPS }, (_, index): Point => {
    const angle = (index / ROUND_STEPS) * FULL_TURN;
    return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
  });
}
/** Consecutive repeated points carry no direction. */
function distinct(points: readonly Point[]): Point[] {
  return points.filter((point, index) => {
    const before = points[index - 1];
    return !before || Math.hypot(point[0] - before[0], point[1] - before[1]) > EPSILON;
  });
}

function join(vertex: Point, before: Point, after: Point, style: StrokeStyle): Polygon | undefined {
  const half = style.width / HALF;
  const turn = cross(before, after),
    straight = dot(before, after);
  if (Math.abs(turn) < EPSILON && straight > 0) return undefined;
  if (style.join === "round") return disc(vertex, half);
  const side = turn > 0 ? -1 : 1;
  const first = add(vertex, leftOf(before, half * side)),
    second = add(vertex, leftOf(after, half * side));
  if (style.join === "miter") {
    const bisector = add(leftOf(before, 1), leftOf(after, 1)),
      length = dot(bisector, bisector);
    // 2 / |e0 + e1| is the miter length over the line width, as Quartz defines the limit.
    if (length > EPSILON && HALF / Math.sqrt(length) <= style.miterLimit) {
      const tip = add(vertex, scale(bisector, (HALF * half * side) / length));
      return [vertex, first, tip, second];
    }
  }
  return [vertex, first, second];
}

function capPolygon(at: Point, outward: Point, style: StrokeStyle): Polygon | undefined {
  const half = style.width / HALF;
  if (style.cap === "round") return disc(at, half);
  if (style.cap !== "square") return undefined;
  const side = leftOf(outward, half),
    tip = add(at, scale(outward, half));
  return [add(at, side), add(tip, side), sub(tip, side), sub(at, side)];
}

/** The distinct vertices of a polyline; a closed one does not repeat its first point. */
function vertices({ points, closed }: Polyline): Point[] {
  const ring = distinct(points);
  const [first] = ring,
    last = ring.at(-1);
  if (closed && first && last && ring.length > 1 && !distinct([last, first])[1]) ring.pop();
  return ring;
}

/** A zero-length subpath paints a dot only when its caps are round or square. */
function dotPolygon(at: Point, style: StrokeStyle): Polygon[] {
  const half = style.width / HALF;
  if (style.cap === "round") return [disc(at, half)];
  if (style.cap !== "square") return [];
  return [
    [
      add(at, [-half, -half]),
      add(at, [half, -half]),
      add(at, [half, half]),
      add(at, [-half, half]),
    ],
  ];
}

function strokeLine(line: Polyline, style: StrokeStyle): Polygon[] {
  const half = style.width / HALF,
    ring = vertices(line),
    { closed } = line;
  const [first] = ring;
  if (!first) return [];
  if (ring.length === 1) return dotPolygon(first, style);
  const count = closed ? ring.length : ring.length - 1;
  const at = (index: number): Point => ring[index % ring.length] ?? first;
  const directions = Array.from({ length: count }, (_, index): Point => {
    const delta = sub(at(index + 1), at(index));
    return scale(delta, 1 / Math.hypot(delta[0], delta[1]));
  });
  const pieces: Polygon[] = directions.map((direction, index) => {
    const side = leftOf(direction, half);
    return [
      add(at(index), side),
      add(at(index + 1), side),
      sub(at(index + 1), side),
      sub(at(index), side),
    ];
  });
  const turns = closed ? count : count - 1;
  for (let index = 0; index < turns; index++) {
    const piece = join(
      at(index + 1),
      directions[index] ?? [1, 0],
      directions[(index + 1) % count] ?? [1, 0],
      style,
    );
    if (piece) pieces.push(piece);
  }
  if (!closed) {
    const start = capPolygon(first, scale(directions[0] ?? [1, 0], -1), style),
      end = capPolygon(at(count), directions[count - 1] ?? [1, 0], style);
    for (const cap of [start, end]) if (cap) pieces.push(cap);
  }
  return pieces;
}

/** The union of convex polygons a stroke of the polylines paints, all wound the same way. */
export function strokeOutline(lines: readonly Polyline[], style: StrokeStyle): Polygon[] {
  if (!(style.width > 0)) return [];
  return lines.flatMap((line) => strokeLine(line, style)).map(oriented);
}

/** Closed move/line/close segments for each polygon. */
export function polygonSegments(polygons: readonly Polygon[]): Segment[] {
  return polygons.flatMap((polygon): Segment[] => [
    ...polygon.map((to, index): Segment => ({ op: index ? "line" : "move", to })),
    { op: "close" },
  ]);
}
