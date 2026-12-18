import { arcSegments, currentPoint, resolved } from "../../../graphics/core-graphics/path-geometry";
import { ellipse, rectangle, roundedRectangle } from "../../../graphics/core-graphics/path-shapes";
import { mapped, type Point, type Segment } from "../../../graphics/core-graphics/paths";

/** UIRectCorner. */
export const RectCorner = { TopLeft: 1, TopRight: 2, BottomLeft: 4, BottomRight: 8 } as const;
const HALF = 2;
/** Control-point distance for a quarter-ellipse cubic. */
const KAPPA = 0.5522847498;
const TRANSFORM_FLOATS = 6;

export { ellipse, rectangle, roundedRectangle };

/** True once the path has a current point, which lines and curves continue from. */
export const hasCurrentPoint = (segments: readonly Segment[]): boolean =>
  currentPoint(segments) !== undefined;

/** The segments of an arc; without a current point the arc starts the path. */
export function arc(
  segments: readonly Segment[],
  center: Point,
  radius: number,
  start: number,
  end: number,
  clockwise: boolean,
): Segment[] {
  const parts = arcSegments(center, radius, start, end, clockwise);
  const [first, ...rest] = parts;
  return first?.op === "line" && !hasCurrentPoint(segments)
    ? [{ op: "move", to: first.to }, ...rest]
    : parts;
}

const toward = (from: Point, to: Point): Point => [
  from[0] + (to[0] - from[0]) * KAPPA,
  from[1] + (to[1] - from[1]) * KAPPA,
];
/** The edge into a corner: square, or a quarter-ellipse between the two points beside it. */
function cornerSegments(rounded: boolean, corner: Point, before: Point, after: Point): Segment[] {
  if (!rounded) return [{ op: "line", to: corner }];
  return [
    { op: "line", to: before },
    { op: "curve", first: toward(before, corner), second: toward(after, corner), to: after },
  ];
}

/** A rectangle with elliptical corners of `rx` by `ry` on the corners in the UIRectCorner `mask`. */
export function cornerRectangle(
  [x, y, width, height]: readonly [number, number, number, number],
  mask: number,
  [cornerWidth, cornerHeight]: readonly [number, number],
): Segment[] {
  const left = Math.min(x, x + width),
    top = Math.min(y, y + height),
    right = Math.max(x, x + width),
    bottom = Math.max(y, y + height);
  const rx = Math.max(0, Math.min(cornerWidth, (right - left) / HALF)),
    ry = Math.max(0, Math.min(cornerHeight, (bottom - top) / HALF));
  const round = (corner: number) => Boolean(mask & corner) && rx > 0 && ry > 0;
  const dx = (corner: number) => (round(corner) ? rx : 0),
    dy = (corner: number) => (round(corner) ? ry : 0);
  const { TopLeft, TopRight, BottomRight, BottomLeft } = RectCorner;
  return [
    { op: "move", to: [left + dx(TopLeft), top] },
    ...cornerSegments(
      round(TopRight),
      [right, top],
      [right - dx(TopRight), top],
      [right, top + dy(TopRight)],
    ),
    ...cornerSegments(
      round(BottomRight),
      [right, bottom],
      [right, bottom - dy(BottomRight)],
      [right - dx(BottomRight), bottom],
    ),
    ...cornerSegments(
      round(BottomLeft),
      [left, bottom],
      [left + dx(BottomLeft), bottom],
      [left, bottom - dy(BottomLeft)],
    ),
    ...cornerSegments(
      round(TopLeft),
      [left, top],
      [left, top + dy(TopLeft)],
      [left + dx(TopLeft), top],
    ),
    { op: "close" },
  ];
}

/** The segments mapped through a CGAffineTransform's a, b, c, d, tx, ty. */
export function transformed(segments: readonly Segment[], matrix: readonly number[]): Segment[] {
  const [a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0] = matrix.slice(0, TRANSFORM_FLOATS);
  const scale = Math.sqrt(Math.abs(a * d - b * c));
  return segments.map((segment) =>
    mapped(segment, ([x, y]) => [a * x + c * y + tx, b * x + d * y + ty], scale),
  );
}

/** Each subpath drawn backwards, starting from its last point. */
export function reversed(segments: readonly Segment[]): Segment[] {
  const output: Segment[] = [];
  let points: Point[] = [],
    parts: Segment[] = [],
    closed = false;
  const flush = () => {
    const last = points[points.length - 1];
    if (!last) return;
    output.push({ op: "move", to: last });
    for (let index = parts.length - 1; index >= 0; index--) {
      const part = parts[index],
        to = points[index];
      if (!part || !to) continue;
      if (part.op === "curve")
        output.push({ op: "curve", first: part.second, second: part.first, to });
      else if (part.op === "quad") output.push({ op: "quad", control: part.control, to });
      else output.push({ op: "line", to });
    }
    if (closed) output.push({ op: "close" });
  };
  for (const segment of resolved(segments)) {
    if (segment.op === "move") {
      flush();
      points = [segment.to];
      parts = [];
      closed = false;
    } else if (segment.op === "close") closed = true;
    else if (segment.op !== "arcTo") {
      parts.push(segment);
      points.push(segment.to);
    }
  }
  flush();
  return output;
}
