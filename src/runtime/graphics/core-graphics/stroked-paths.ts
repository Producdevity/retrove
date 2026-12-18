import { floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "./context-calls";
import { dashPolylines, validDash } from "./path-dash";
import { flattenPath } from "./path-flatten";
import {
  polygonSegments,
  strokeOutline,
  type LineCap,
  type LineJoin,
  type StrokeStyle,
} from "./path-stroke";
import { mapped, transform, type Segment } from "./paths";
import type { QuartzTable } from "./quartz-table";
import type { ContextObject } from "./quartz-types";
import { userPath } from "./context-space";
import type { PathCanvas } from "./tracked-path";

export interface StrokedPathHost {
  floats(address: number, count: number): number[];
  readonly paths: QuartzTable<Segment[]>;
  context(pointer: number): ContextObject | undefined;
  path(pointer: number): PathCanvas | null;
  bounds(pointer: number, x: number, y: number, width: number, height: number): void;
}
const CAPS: readonly LineCap[] = ["butt", "round", "square"];
const JOINS: readonly LineJoin[] = ["miter", "round", "bevel"];
const Stroke = { Path: 0, Transform: 1, Width: 2, Cap: 3, Join: 4, Miter: 5 } as const;
const Dash = { Path: 0, Transform: 1, Phase: 2, Lengths: 3, Count: 4 } as const;

/** The outline of a stroke of `segments`, optionally dashed first, as closed polygons. */
export function strokedSegments(
  segments: readonly Segment[],
  style: StrokeStyle,
  dash?: { readonly lengths: readonly number[]; readonly phase: number },
): Segment[] {
  const lines = flattenPath(segments);
  const dashed =
    dash && validDash(dash.lengths) ? dashPolylines(lines, dash.lengths, dash.phase) : lines;
  return polygonSegments(strokeOutline(dashed, style));
}

/** The dashes of `segments` as open subpaths. */
export function dashedSegments(
  segments: readonly Segment[],
  lengths: readonly number[],
  phase: number,
): Segment[] {
  return dashPolylines(flattenPath(segments), lengths, phase).flatMap((line) =>
    line.points.map((to, index): Segment => ({ op: index ? "line" : "move", to })),
  );
}

const argument = (args: GuestArguments, index: number): number => floatFromBits(args(index));

/** The bounds of the points of closed polygons, as x, y, width, height. */
function extent(
  segments: readonly Segment[],
): readonly [number, number, number, number] | undefined {
  const points = segments.flatMap((segment) => ("to" in segment ? [segment.to] : []));
  if (!points.length) return undefined;
  const xs = points.map(([x]) => x),
    ys = points.map(([, y]) => y);
  const left = Math.min(...xs),
    top = Math.min(...ys);
  return [left, top, Math.max(...xs) - left, Math.max(...ys) - top];
}

/** CGPathCreateCopyByStrokingPath, CGPathCreateCopyByDashingPath and CGContextReplacePathWithStrokedPath. */
export function strokedPathImports(host: StrokedPathHost): Imports {
  const mapPath = (segments: readonly Segment[], pointer: number): Segment[] => {
    const { map, scale } = transform(host, pointer);
    return segments.map((segment) => mapped(segment, map, scale));
  };
  const replace = (pointer: number) => {
    const object = host.context(pointer),
      canvas = host.path(pointer);
    if (!object || !canvas) return;
    const { lineCap, lineJoin, lineWidth, miterLimit, lineDashOffset } = object.canvas;
    const outline = strokedSegments(
      userPath(object),
      { width: lineWidth, cap: lineCap, join: lineJoin, miterLimit },
      { lengths: object.canvas.getLineDash(), phase: lineDashOffset },
    );
    object.bounds = null;
    canvas.beginPath();
    for (const segment of outline) {
      if (segment.op === "move") canvas.moveTo(...segment.to);
      else if (segment.op === "line") canvas.lineTo(...segment.to);
      else if (segment.op === "close") canvas.closePath();
    }
    const box = extent(outline);
    if (box) host.bounds(pointer, ...box);
  };
  return {
    _CGPathCreateCopyByStrokingPath: (a) => {
      const path = host.paths.get(a(Stroke.Path));
      if (!path) return 0;
      const style: StrokeStyle = {
        width: argument(a, Stroke.Width),
        cap: CAPS[a(Stroke.Cap)] ?? "butt",
        join: JOINS[a(Stroke.Join)] ?? "miter",
        miterLimit: argument(a, Stroke.Miter),
      };
      return host.paths.add(mapPath(strokedSegments(path, style), a(Stroke.Transform)));
    },
    _CGPathCreateCopyByDashingPath: (a) => {
      const path = host.paths.get(a(Dash.Path));
      if (!path) return 0;
      const lengths =
        a(Dash.Lengths) && a(Dash.Count) ? host.floats(a(Dash.Lengths), a(Dash.Count)) : [];
      const moved = mapPath(path, a(Dash.Transform));
      const dashed = validDash(lengths)
        ? dashedSegments(moved, lengths, argument(a, Dash.Phase))
        : moved;
      return host.paths.add(dashed);
    },
    _CGContextReplacePathWithStrokedPath: (a) => replace(a(0)),
  };
}
