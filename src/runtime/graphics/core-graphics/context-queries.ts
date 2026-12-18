import { applyToPoint } from "./affine";
import type { Imports } from "./context-calls";
import { addDeviceBounds, fillRect } from "./context-raster";
import { Stret, userPath } from "./context-space";
import { currentPoint, pathEdges } from "./path-geometry";
import type { Segment } from "./paths";
import { floatWords, type ContextObject, type QuartzObjects } from "./quartz-objects";
import type { QuartzTable } from "./quartz-table";
import { RECT_FLOATS, rectChunks } from "./rect-lists";
import { storeFloats } from "./struct-store";
import { canvasMatrix, trackedPath } from "./tracked-path";

const NULL_RECT = [Infinity, Infinity, 0, 0] as const;
const ORIGIN = [0, 0] as const;
const POINT_FLOATS = 2;
/** CGPathDrawingMode */
const PathMode = { Fill: 0, EOFill: 1, Stroke: 2, FillStroke: 3, EOFillStroke: 4 } as const;
const Contains = { Context: 0, Point: 1, Mode: 3 } as const;
const Rects = { Context: 0, Address: 1, Count: 2 } as const;

function containsPoint(object: ContextObject, x: number, y: number, mode: number): boolean {
  const [px, py] = applyToPoint(canvasMatrix(object.canvas), x, y);
  const rule = mode === PathMode.EOFill || mode === PathMode.EOFillStroke ? "evenodd" : "nonzero";
  const fills = mode !== PathMode.Stroke,
    strokes = mode >= PathMode.Stroke;
  const { canvas } = object;
  return (
    (fills && canvas.isPointInPath(px, py, rule)) || (strokes && canvas.isPointInStroke(px, py))
  );
}

/** CGContext path queries (empty, current point, bounds, hit test, copy) and rectangle lists. */
export function contextQueryImports(
  objects: QuartzObjects,
  paths: QuartzTable<Segment[]>,
): Imports {
  const store = (destination: number, values: readonly number[]) =>
    storeFloats(objects.cpu, destination, values);
  const eachRect = (a: (index: number) => number, visit: (rect: readonly number[]) => void) => {
    const count = a(Rects.Count);
    const values =
      a(Rects.Address) && count ? objects.floats(a(Rects.Address), count * RECT_FLOATS) : [];
    rectChunks(values).forEach(visit);
  };
  return {
    _CGContextIsPathEmpty: (a) => Number(!objects.context(a(0))?.path.length),
    _CGContextGetPathCurrentPoint: (a) => {
      const object = objects.context(a(Stret.Context));
      return store(a(Stret.Destination), (object && currentPoint(userPath(object))) ?? ORIGIN);
    },
    _CGContextGetPathBoundingBox: (a) => {
      const object = objects.context(a(Stret.Context));
      const edges = object && pathEdges(userPath(object), false);
      if (!edges) return store(a(Stret.Destination), NULL_RECT);
      const [left, top, right, bottom] = edges;
      return store(a(Stret.Destination), [left, top, right - left, bottom - top]);
    },
    _CGContextPathContainsPoint: (a) => {
      const object = objects.context(a(Contains.Context));
      if (!object?.path.length) return 0;
      const [x = 0, y = 0] = floatWords(a, Contains.Point, POINT_FLOATS);
      return Number(containsPoint(object, x, y, a(Contains.Mode)));
    },
    _CGContextCopyPath: (a) => {
      const object = objects.context(a(0));
      return object ? paths.add(userPath(object)) : 0;
    },
    _CGContextAddRects: (a) => {
      const path = trackedPath(objects, a(Rects.Context));
      eachRect(a, ([x = 0, y = 0, width = 0, height = 0]) => {
        path?.rect(x, y, width, height);
        addDeviceBounds(objects, a(Rects.Context), x, y, width, height);
      });
    },
    _CGContextFillRects: (a) => {
      const object = objects.context(a(Rects.Context));
      if (object)
        eachRect(a, ([x = 0, y = 0, width = 0, height = 0]) =>
          fillRect(object, x, y, width, height),
        );
    },
  };
}
