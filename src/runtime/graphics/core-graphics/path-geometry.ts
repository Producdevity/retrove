import type { Point, Segment } from "./paths";

export type { Point };
/** left, top, right, bottom */
export type Edges = readonly [number, number, number, number];
/** CGPathElementType values. */
export const ElementType = { Move: 0, Line: 1, Quad: 2, Curve: 3, Close: 4 } as const;
export interface PathElement {
  readonly type: number;
  readonly points: readonly Point[];
}

const HALF = 2;
const FULL_TURN = Math.PI * HALF;
const QUARTER_TURN = Math.PI / HALF;
const ARC_DIVISOR = 4;
const CUBIC_WEIGHT = 3;
const CUBIC_ARC = ARC_DIVISOR / CUBIC_WEIGHT;
const DISCRIMINANT_FACTOR = 4;
const SEGMENT_EPSILON = 1e-9;
const COLLINEAR_EPSILON = 1e-12;
const RECT_CORNERS = 4;
const QUAD_WEIGHT = 2;

const unit = (from: Point, to: Point): readonly [number, number, number] => {
  const x = to[0] - from[0],
    y = to[1] - from[1],
    length = Math.hypot(x, y);
  return length ? [x / length, y / length, length] : [0, 0, 0];
};

/** Curves for an arc from `start` through `sweep` radians (negative runs backwards). */
export function arcBySweep(center: Point, radius: number, start: number, sweep: number): Segment[] {
  const count = Math.max(1, Math.ceil(Math.abs(sweep) / QUARTER_TURN - SEGMENT_EPSILON)),
    step = sweep / count,
    handle = CUBIC_ARC * Math.tan(step / ARC_DIVISOR) * radius;
  return Array.from({ length: count }, (_, index): Segment => {
    const from = start + index * step,
      to = from + step;
    const at = (angle: number): Point => [
      center[0] + radius * Math.cos(angle),
      center[1] + radius * Math.sin(angle),
    ];
    const [x0, y0] = at(from),
      [x3, y3] = at(to);
    return {
      op: "curve",
      first: [x0 - handle * Math.sin(from), y0 + handle * Math.cos(from)],
      second: [x3 + handle * Math.sin(to), y3 - handle * Math.cos(to)],
      to: [x3, y3],
    };
  });
}

/**
 * CGContextAddArc: a line (or the first point) to the start, then the arc. A sweep of a full turn
 * or more is a complete circle, and `clockwise` runs towards decreasing angles.
 */
export function arcSegments(
  center: Point,
  radius: number,
  start: number,
  end: number,
  clockwise: boolean,
): Segment[] {
  let delta = clockwise ? start - end : end - start;
  delta = delta >= FULL_TURN ? FULL_TURN : ((delta % FULL_TURN) + FULL_TURN) % FULL_TURN;
  const begin: Point = [center[0] + radius * Math.cos(start), center[1] + radius * Math.sin(start)];
  return [
    { op: "line", to: begin },
    ...arcBySweep(center, radius, start, clockwise ? -delta : delta),
  ];
}

/** CGContextAddArcToPoint: the line to the first tangent point and the arc to the second. */
export function arcToSegments(from: Point, corner: Point, to: Point, radius: number): Segment[] {
  const [ax, ay, aLength] = unit(corner, from),
    [bx, by, bLength] = unit(corner, to);
  const cross = ax * by - ay * bx;
  if (!(radius > 0) || !aLength || !bLength || Math.abs(cross) < COLLINEAR_EPSILON)
    return [{ op: "line", to: corner }];
  const half = Math.acos(Math.max(-1, Math.min(1, ax * bx + ay * by))) / HALF,
    reach = radius / Math.tan(half),
    bisector = Math.hypot(ax + bx, ay + by),
    middle = radius / Math.sin(half) / bisector;
  const center: Point = [corner[0] + (ax + bx) * middle, corner[1] + (ay + by) * middle];
  const first: Point = [corner[0] + ax * reach, corner[1] + ay * reach],
    second: Point = [corner[0] + bx * reach, corner[1] + by * reach];
  const angle = (point: Point) => Math.atan2(point[1] - center[1], point[0] - center[0]);
  const start = angle(first);
  const sweep =
    ((((angle(second) - start + Math.PI) % FULL_TURN) + FULL_TURN) % FULL_TURN) - Math.PI;
  return [{ op: "line", to: first }, ...arcBySweep(center, radius, start, sweep)];
}

/** The segments with every arcTo replaced by the line and curves CGPath stores for it. */
export function resolved(segments: readonly Segment[]): Segment[] {
  const output: Segment[] = [];
  let current: Point | undefined, start: Point | undefined;
  for (const segment of segments) {
    const parts =
      segment.op === "arcTo"
        ? current
          ? arcToSegments(current, segment.from, segment.to, segment.radius)
          : [{ op: "move", to: segment.from } satisfies Segment]
        : [segment];
    for (const part of parts) {
      output.push(part);
      if (part.op === "close") current = start;
      else if (part.op !== "arcTo") {
        current = part.to;
        if (part.op === "move") start = part.to;
      }
    }
  }
  return output;
}

/** The point the next segment continues from. */
export function currentPoint(segments: readonly Segment[]): Point | undefined {
  let current: Point | undefined, start: Point | undefined;
  for (const segment of resolved(segments)) {
    if (segment.op === "close") current = start;
    else if (segment.op !== "arcTo") {
      current = segment.to;
      if (segment.op === "move") start = segment.to;
    }
  }
  return current;
}

export function pathElements(segments: readonly Segment[]): PathElement[] {
  return resolved(segments).map((segment): PathElement => {
    switch (segment.op) {
      case "close":
        return { type: ElementType.Close, points: [] };
      case "move":
        return { type: ElementType.Move, points: [segment.to] };
      case "line":
        return { type: ElementType.Line, points: [segment.to] };
      case "quad":
        return { type: ElementType.Quad, points: [segment.control, segment.to] };
      case "curve":
        return { type: ElementType.Curve, points: [segment.first, segment.second, segment.to] };
      default:
        return { type: ElementType.Close, points: [] };
    }
  });
}

export function pathsEqual(first: readonly Segment[], second: readonly Segment[]): boolean {
  const left = pathElements(first),
    right = pathElements(second);
  return (
    left.length === right.length &&
    left.every((element, index) => {
      const other = right[index];
      return (
        other?.type === element.type &&
        element.points.every(
          (point, at) => point[0] === other.points[at]?.[0] && point[1] === other.points[at]?.[1],
        )
      );
    })
  );
}

const cubicAt = (a: number, b: number, c: number, d: number, t: number): number => {
  const u = 1 - t;
  return (
    u * u * u * a + CUBIC_WEIGHT * u * u * t * b + CUBIC_WEIGHT * u * t * t * c + t * t * t * d
  );
};
/** Parameters where one coordinate of a cubic has a turning point. */
function cubicTurns(a: number, b: number, c: number, d: number): number[] {
  const qa = -a + CUBIC_WEIGHT * b - CUBIC_WEIGHT * c + d,
    qb = HALF * (a - HALF * b + c),
    qc = b - a;
  if (Math.abs(qa) < SEGMENT_EPSILON)
    return Math.abs(qb) < SEGMENT_EPSILON ? [] : [-qc / qb].filter((t) => t > 0 && t < 1);
  const disc = qb * qb - DISCRIMINANT_FACTOR * qa * qc;
  if (disc < 0) return [];
  const root = Math.sqrt(disc);
  return [(-qb + root) / (HALF * qa), (-qb - root) / (HALF * qa)].filter((t) => t > 0 && t < 1);
}

/**
 * The box around a path: with `tight`, only the drawn outline; without it, every point including
 * the control points. Undefined when nothing is drawn.
 */
export function pathEdges(segments: readonly Segment[], tight: boolean): Edges | undefined {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  const add = ([x, y]: Point) => {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  };
  let current: Point | undefined, start: Point | undefined, pending: Point | undefined;
  const begin = () => {
    if (pending) add(pending);
    pending = undefined;
  };
  for (const segment of resolved(segments)) {
    if (segment.op === "move") {
      pending = start = current = segment.to;
    } else if (segment.op === "close") {
      current = start;
    } else if (segment.op !== "arcTo") {
      begin();
      const from = current ?? segment.to;
      if (segment.op === "curve" && tight) {
        for (const axis of [0, 1] as const)
          for (const t of cubicTurns(
            from[axis],
            segment.first[axis],
            segment.second[axis],
            segment.to[axis],
          )) {
            const at = (index: 0 | 1) =>
              cubicAt(
                from[index],
                segment.first[index],
                segment.second[index],
                segment.to[index],
                t,
              );
            add([at(0), at(1)]);
          }
        add(segment.to);
      } else if (segment.op === "quad" && tight) {
        for (const axis of [0, 1] as const) {
          const a = from[axis],
            b = segment.control[axis],
            c = segment.to[axis],
            denominator = a - QUAD_WEIGHT * b + c;
          const t = denominator ? (a - b) / denominator : -1;
          if (t > 0 && t < 1) {
            const mix = (index: 0 | 1) =>
              (1 - t) * (1 - t) * from[index] +
              QUAD_WEIGHT * (1 - t) * t * segment.control[index] +
              t * t * segment.to[index];
            add([mix(0), mix(1)]);
          }
        }
        add(segment.to);
      } else {
        if (segment.op === "curve") {
          add(segment.first);
          add(segment.second);
        }
        if (segment.op === "quad") add(segment.control);
        add(segment.to);
      }
      current = segment.to;
    }
  }
  return left <= right ? [left, top, right, bottom] : undefined;
}

/** The rectangle a path draws when it is exactly one axis-aligned rectangle. */
export function pathRect(segments: readonly Segment[]): Edges | undefined {
  const elements = pathElements(segments).filter((element) => element.type !== ElementType.Close);
  const [first, ...rest] = elements;
  if (first?.type !== ElementType.Move || rest.some((element) => element.type !== ElementType.Line))
    return undefined;
  const points = elements.flatMap((element) => element.points);
  const closed =
    points.length === RECT_CORNERS + 1 &&
    points[RECT_CORNERS]?.every((v, i) => v === points[0]?.[i]);
  const corners = closed ? points.slice(0, RECT_CORNERS) : points;
  if (corners.length !== RECT_CORNERS) return undefined;
  const xs = new Set(corners.map(([x]) => x)),
    ys = new Set(corners.map(([, y]) => y));
  const axisAligned = corners.every(([x, y], index) => {
    const [nx, ny] = corners[(index + 1) % RECT_CORNERS] ?? [x, y];
    return (x === nx) !== (y === ny);
  });
  if (xs.size !== HALF || ys.size !== HALF || !axisAligned) return undefined;
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
