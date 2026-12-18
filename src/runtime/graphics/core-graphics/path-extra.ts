import { floatFromBits, WORD_BYTES } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "./context-calls";
import {
  arcBySweep,
  arcSegments,
  currentPoint,
  pathEdges,
  pathElements,
  pathRect,
  pathsEqual,
} from "./path-geometry";
import { ellipse, rectangle, roundedRectangle } from "./path-shapes";
import { mapped, transform, type Segment } from "./paths";
import type { QuartzTable } from "./quartz-table";
import { rectChunks } from "./rect-lists";
import { storeFloats } from "./struct-store";

const NULL_RECT = [Infinity, Infinity, 0, 0] as const;
const RECT_FLOATS = 4;
const POINT_FLOATS = 2;
/** CGPathElement is { int type; CGPoint *points } with up to three points. */
const ELEMENT_BYTES = WORD_BYTES + WORD_BYTES;
const MAX_ELEMENT_POINTS = 3;
const Arg = {
  Path: 0,
  Transform: 1,
  Values: 2,
  Count: 3,
  Second: 1,
  Info: 1,
  Callback: 2,
} as const;
const Stret = { Destination: 0, Path: 1 } as const;
const ARC_FLOATS = 5;
const ROUNDED_FLOATS = RECT_FLOATS + POINT_FLOATS;

interface ExtraHost {
  floats(address: number, count: number): number[];
  allocate(size: number): number;
  free(pointer: number): void;
  write(address: number, bytes: Uint8Array): void;
  callGuest?: ((target: number, args: number[]) => Promise<number>) | undefined;
}

const floatArgs = (args: GuestArguments, first: number, count: number): number[] =>
  Array.from({ length: count }, (_, index) => floatFromBits(args(first + index)));

/** The CGPath construction, copy and query functions that build on the stored segments. */
export function pathExtraImports(host: ExtraHost, paths: QuartzTable<Segment[]>): Imports {
  return { ...pathBuilders(host, paths), ...pathQueries(host, paths) };
}

/** The first point a segment visits. */
function startOf(segment: Exclude<Segment, { op: "close" }>): readonly [number, number] {
  switch (segment.op) {
    case "curve":
      return segment.first;
    case "quad":
      return segment.control;
    case "arcTo":
      return segment.from;
    default:
      return segment.to;
  }
}

function pathBuilders(host: ExtraHost, paths: QuartzTable<Segment[]>): Imports {
  const transformed = (segments: readonly Segment[], pointer: number): Segment[] => {
    const { map, scale } = transform(host, pointer);
    return segments.map((segment) => mapped(segment, map, scale));
  };
  /** Appends to a path, starting it with a move when it is empty as CGPath does. */
  const append = (path: Segment[], segments: readonly Segment[]) => {
    const [first] = segments;
    if (!path.length && first && first.op !== "move" && first.op !== "close")
      path.push({ op: "move", to: startOf(first) });
    path.push(...segments);
  };
  const create = (segments: Segment[], pointer: number) =>
    paths.add(transformed(segments, pointer));
  const add = (args: GuestArguments, segments: Segment[]) => {
    const path = paths.get(args(Arg.Path));
    if (path) append(path, transformed(segments, args(Arg.Transform)));
  };
  const list = (address: number, count: number, size: number) =>
    address && count ? host.floats(address, count * size) : [];
  const copy = (a: GuestArguments) => {
    const path = paths.get(a(Arg.Path));
    return path ? create([...path], a(Arg.Transform)) : 0;
  };
  return {
    _CGPathCreateWithRect: (a) => create(rectangle(floatArgs(a, 0, RECT_FLOATS)), a(RECT_FLOATS)),
    _CGPathCreateWithEllipseInRect: (a) =>
      create(ellipse(floatArgs(a, 0, RECT_FLOATS)), a(RECT_FLOATS)),
    _CGPathCreateWithRoundedRect: (a) =>
      create(roundedRectangle(floatArgs(a, 0, ROUNDED_FLOATS)), a(ROUNDED_FLOATS)),
    _CGPathAddRoundedRect: (a) =>
      add(a, roundedRectangle(floatArgs(a, Arg.Values, ROUNDED_FLOATS))),
    _CGPathAddArc: (a) => {
      const [x = 0, y = 0, radius = 0, start = 0, end = 0] = floatArgs(a, Arg.Values, ARC_FLOATS);
      add(a, arcSegments([x, y], radius, start, end, Boolean(a(Arg.Values + ARC_FLOATS))));
    },
    _CGPathAddRelativeArc: (a) => {
      const [x = 0, y = 0, radius = 0, start = 0, delta = 0] = floatArgs(a, Arg.Values, ARC_FLOATS);
      add(a, [
        { op: "line", to: [x + radius * Math.cos(start), y + radius * Math.sin(start)] },
        ...arcBySweep([x, y], radius, start, delta),
      ]);
    },
    _CGPathAddLines: (a) => {
      const points = list(a(Arg.Values), a(Arg.Count), POINT_FLOATS);
      add(
        a,
        Array.from({ length: points.length / POINT_FLOATS }, (_, index): Segment => ({
          op: index ? "line" : "move",
          to: [points[index * POINT_FLOATS] ?? 0, points[index * POINT_FLOATS + 1] ?? 0],
        })),
      );
    },
    _CGPathAddRects: (a) =>
      add(
        a,
        rectChunks(list(a(Arg.Values), a(Arg.Count), RECT_FLOATS)).flatMap((rect) =>
          rectangle(rect),
        ),
      ),
    _CGPathAddPath: (a) => {
      const other = paths.get(a(Arg.Values));
      if (other) add(a, [...other]);
    },
    _CGPathCreateCopyByTransformingPath: copy,
    _CGPathCreateMutableCopyByTransformingPath: copy,
  };
}

function pathQueries(host: ExtraHost, paths: QuartzTable<Segment[]>): Imports {
  const store = (destination: number, values: readonly number[]) =>
    storeFloats(host, destination, values);
  const edgesRect = (segments: readonly Segment[], tight: boolean) => {
    const edges = pathEdges(segments, tight);
    if (!edges) return NULL_RECT;
    const [left, top, right, bottom] = edges;
    return [left, top, right - left, bottom - top];
  };
  const reportElements = async (path: readonly Segment[], callback: number, info: number) => {
    if (!host.callGuest) return;
    const memory = host.allocate(ELEMENT_BYTES + MAX_ELEMENT_POINTS * POINT_FLOATS * WORD_BYTES);
    if (!memory) return;
    try {
      const points = memory + ELEMENT_BYTES;
      for (const element of pathElements(path)) {
        const view = new DataView(new ArrayBuffer(ELEMENT_BYTES));
        view.setInt32(0, element.type, true);
        view.setUint32(WORD_BYTES, points, true);
        host.write(memory, new Uint8Array(view.buffer));
        storeFloats(host, points, element.points.flat());
        await host.callGuest(callback, [info, memory]);
      }
    } finally {
      host.free(memory);
    }
  };
  return {
    _CGPathEqualToPath: (a) =>
      Number(pathsEqual(paths.get(a(Arg.Path)) ?? [], paths.get(a(Arg.Second)) ?? [])),
    _CGPathGetBoundingBox: (a) =>
      store(a(Stret.Destination), edgesRect(paths.get(a(Stret.Path)) ?? [], false)),
    _CGPathGetPathBoundingBox: (a) =>
      store(a(Stret.Destination), edgesRect(paths.get(a(Stret.Path)) ?? [], true)),
    _CGPathGetCurrentPoint: (a) =>
      store(a(Stret.Destination), currentPoint(paths.get(a(Stret.Path)) ?? []) ?? [0, 0]),
    _CGPathIsRect: (a) => {
      const box = pathRect(paths.get(a(Arg.Path)) ?? []);
      if (box && a(Arg.Second)) {
        const [left, top, right, bottom] = box;
        store(a(Arg.Second), [left, top, right - left, bottom - top]);
      }
      return Number(Boolean(box));
    },
    _CGPathApply: async (a) => {
      const path = paths.get(a(Arg.Path));
      if (path && a(Arg.Callback)) await reportElements(path, a(Arg.Callback), a(Arg.Info));
    },
  };
}
