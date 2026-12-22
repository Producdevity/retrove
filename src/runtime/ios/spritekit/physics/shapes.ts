import type { Point } from "../../uikit/touch/view-data";
import { HALF } from "../constants";
import { EngineShapeKind, type EngineShape } from "./engine";
import { POINTS_PER_METER } from "./units";

/** A part of a body, in the coordinates of its node before scaling. */
export type BodyShape =
  | { readonly kind: "circle"; readonly center: Point; readonly radius: number }
  | { readonly kind: "polygon"; readonly points: readonly Point[] }
  | { readonly kind: "edges"; readonly points: readonly Point[]; readonly closed: boolean };

/** How the mass of a body is spread. */
export interface Spread {
  /** In square metres. */
  readonly area: number;
  /** The centre of mass, in points. */
  readonly center: Readonly<Point>;
  /** The moment of inertia around that centre for every kilogram, in square metres. */
  readonly inertia: number;
}

const ENGINE_CORNERS = 8;
const CORNERS_OF_TRIANGLE = 3;
/** The engine cannot use shorter edges or smaller polygons, in metres and square metres. */
const SHORTEST_EDGE = 0.005;
const SMALLEST_AREA = 1e-8;
const TRIANGLE_CENTER = 6;
const TRIANGLE_INERTIA = 12;

const cross = (from: Readonly<Point>, a: Readonly<Point>, b: Readonly<Point>) =>
  (a[0] - from[0]) * (b[1] - from[1]) - (a[1] - from[1]) * (b[0] - from[0]);

/** The convex hull, counterclockwise and without points on its edges. */
export function convexHull(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (from: readonly Point[]) => {
    const line: Point[] = [];
    for (const point of from) {
      for (;;) {
        const last = line.at(-1),
          before = line.at(-1 - 1);
        if (!last || !before || cross(before, last, point) > 0) break;
        line.pop();
      }
      line.push(point);
    }
    line.pop();
    return line;
  };
  return [...half(sorted), ...half(sorted.toReversed())];
}

/** Adds up area, first and second moments around the origin, in points. */
class Moments {
  area = 0;
  x = 0;
  y = 0;
  second = 0;
  addCircle([x, y]: Readonly<Point>, radius: number): void {
    const area = Math.PI * radius * radius;
    this.area += area;
    this.x += area * x;
    this.y += area * y;
    this.second += area * (radius * radius * HALF + x * x + y * y);
  }
  /** Adds a counterclockwise polygon. */
  addPolygon(points: readonly Point[]): void {
    points.forEach(([x1, y1], index) => {
      const [x2, y2] = points[(index + 1) % points.length] ?? [x1, y1];
      const double = x1 * y2 - x2 * y1;
      this.area += double * HALF;
      this.x += ((x1 + x2) * double) / TRIANGLE_CENTER;
      this.y += ((y1 + y2) * double) / TRIANGLE_CENTER;
      this.second +=
        (double * (x1 * x1 + x1 * x2 + x2 * x2 + y1 * y1 + y1 * y2 + y2 * y2)) / TRIANGLE_INERTIA;
    });
  }
  spread(): Spread {
    const { area, x, y, second } = this,
      square = POINTS_PER_METER * POINTS_PER_METER;
    if (area <= 0) return { area: 0, center: [0, 0], inertia: 0 };
    const center: Point = [x / area, y / area];
    const around = second / area - center[0] * center[0] - center[1] * center[1];
    return { area: area / square, center, inertia: around / square };
  }
}

const scaleRadius = (radius: number, scaleX: number, scaleY: number) =>
  radius * Math.max(Math.abs(scaleX), Math.abs(scaleY));
/** The points of a polygon after scaling, still counterclockwise when that mirrors it. */
function scalePoints(points: readonly Point[], scaleX: number, scaleY: number): Point[] {
  const scaled = points.map(([x, y]): Point => [x * scaleX, y * scaleY]);
  return scaleX * scaleY < 0 ? scaled.reverse() : scaled;
}

/** The spread of a scaled body. Edges have no area and no mass. */
export function spreadOf(shapes: readonly BodyShape[], scaleX = 1, scaleY = 1): Spread {
  const moments = new Moments();
  for (const shape of shapes)
    if (shape.kind === "circle")
      moments.addCircle(
        [shape.center[0] * scaleX, shape.center[1] * scaleY],
        scaleRadius(shape.radius, scaleX, scaleY),
      );
    else if (shape.kind === "polygon")
      moments.addPolygon(scalePoints(shape.points, scaleX, scaleY));
  return moments.spread();
}

const metres = (points: readonly Point[]) =>
  points.flatMap(([x, y]) => [x / POINTS_PER_METER, y / POINTS_PER_METER]);
/** The engine takes polygons of a few corners, so larger ones are cut into a fan. */
function enginePolygons(points: readonly Point[]): EngineShape[] {
  const [first] = points,
    pieces: EngineShape[] = [];
  if (!first || spreadOf([{ kind: "polygon", points }]).area < SMALLEST_AREA) return pieces;
  const others = ENGINE_CORNERS - 1;
  for (let from = 1; from < points.length - 1; from += others - 1)
    pieces.push({
      kind: EngineShapeKind.Polygon,
      radius: 0,
      points: metres([first, ...points.slice(from, from + others)]),
    });
  return pieces;
}

const distance = (a: Readonly<Point>, b: Readonly<Point>) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const middle = (a: Readonly<Point>, b: Readonly<Point>): Point => [
  (a[0] + b[0]) * HALF,
  (a[1] + b[1]) * HALF,
];
/** The point as far beyond `end` as `before` is in front of it. */
const beyond = (end: Readonly<Point>, before: Readonly<Point>): Point => [
  end[0] + end[0] - before[0],
  end[1] + end[1] - before[1],
];
/** Drops points that are too close to the previous one. */
function apart(points: readonly Point[], closed: boolean): Point[] {
  const shortest = SHORTEST_EDGE * POINTS_PER_METER,
    kept: Point[] = [];
  for (const point of points) {
    const last = kept.at(-1);
    if (!last || distance(last, point) > shortest) kept.push(point);
  }
  const [first] = kept,
    last = kept.at(-1);
  if (closed && first && last && kept.length > 1 && distance(first, last) <= shortest) kept.pop();
  return kept;
}
/** Chains collide only on their right side, so edges become two that run in opposite directions. */
function engineEdges(all: readonly Point[], closed: boolean): EngineShape[] {
  const points = apart(all, closed),
    [first, second] = points,
    last = points.at(-1),
    beforeLast = points.at(-1 - 1);
  if (!first || !second || !last || !beforeLast) return [];
  if (points.length < CORNERS_OF_TRIANGLE)
    return [{ kind: EngineShapeKind.Segment, radius: 0, points: metres(points) }];
  let chain: Point[], kind: number;
  if (closed) {
    kind = EngineShapeKind.Loop;
    // A loop has at least four points.
    chain = points.length === CORNERS_OF_TRIANGLE ? [...points, middle(last, first)] : points;
  } else {
    kind = EngineShapeKind.OpenChain;
    // The first and the last edge of a chain only guide what slides past its ends.
    chain = [beyond(first, second), ...points, beyond(last, beforeLast)];
  }
  return [chain, chain.toReversed()].map((line) => ({ kind, radius: 0, points: metres(line) }));
}

/** The shapes of a scaled body for the engine. */
export function engineShapes(
  shapes: readonly BodyShape[],
  scaleX: number,
  scaleY: number,
): EngineShape[] {
  return shapes.flatMap((shape): EngineShape[] => {
    if (shape.kind === "polygon") return enginePolygons(scalePoints(shape.points, scaleX, scaleY));
    if (shape.kind === "edges")
      return engineEdges(
        shape.points.map(([x, y]): Point => [x * scaleX, y * scaleY]),
        shape.closed,
      );
    const radius = scaleRadius(shape.radius, scaleX, scaleY) / POINTS_PER_METER;
    if (radius * radius < SMALLEST_AREA) return [];
    const [x, y] = shape.center;
    return [{ kind: EngineShapeKind.Circle, radius, points: metres([[x * scaleX, y * scaleY]]) }];
  });
}
