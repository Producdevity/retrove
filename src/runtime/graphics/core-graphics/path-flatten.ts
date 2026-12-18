import { cubic, quadratic, tangentArc, type Point } from "./path-hit";
import type { Segment } from "./paths";

export interface Polyline {
  readonly points: Point[];
  readonly closed: boolean;
}

/** The subpaths as polylines, with curves replaced by line segments. */
export function flattenPath(segments: readonly Segment[]): Polyline[] {
  const lines: { points: Point[]; closed: boolean }[] = [];
  let line: { points: Point[]; closed: boolean } | undefined;
  const begin = (at: Point) => {
    line = { points: [at], closed: false };
    lines.push(line);
  };
  for (const segment of segments) {
    const from = line?.points.at(-1);
    if (segment.op === "move") begin(segment.to);
    else if (!line || !from) continue;
    else if (segment.op === "close") {
      line.closed = true;
      const [start = from] = line.points;
      begin(start);
    } else if (segment.op === "curve")
      line.points.push(...cubic(from, segment.first, segment.second, segment.to));
    else if (segment.op === "quad")
      line.points.push(...quadratic(from, segment.control, segment.to));
    else if (segment.op === "arcTo")
      line.points.push(...tangentArc(from, segment.from, segment.to, segment.radius));
    else line.points.push(segment.to);
  }
  return lines.filter((item) => item.points.length > 1 || item.closed);
}
