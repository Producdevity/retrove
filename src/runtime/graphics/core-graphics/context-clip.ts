import { applyToRect, invert } from "./affine";
import type { Imports } from "./context-calls";
import { deviceBounds } from "./context-raster";
import type { Edges } from "./path-geometry";
import { floatWords, type Bounds, type ContextObject, type QuartzObjects } from "./quartz-objects";
import { rectangle } from "./path-shapes";
import { rememberPath } from "./remembered-paths";
import { canvasMatrix } from "./tracked-path";
import { RECT_FLOATS, rectChunks, unionEdges, type Rect } from "./rect-lists";
import { storeFloats } from "./struct-store";

const NULL_RECT = [Infinity, Infinity, 0, 0] as const;
const Argument = { Context: 0, Rects: 1, Count: 2 } as const;
/** CGContextGetClipBoundingBox returns its struct through r0, so the context is argument 1. */
const Stret = { Destination: 0, Context: 1 } as const;

/** Narrows the visible box of a context to `box`, given in canvas pixels. */
export function intersectClip(object: Pick<ContextObject, "clip">, box: Edges): void {
  const [left, top, right, bottom] = box;
  const [oldLeft, oldTop, oldRight, oldBottom] = object.clip ?? [
    -Infinity,
    -Infinity,
    Infinity,
    Infinity,
  ];
  object.clip = [
    Math.max(left, oldLeft),
    Math.max(top, oldTop),
    Math.min(right, oldRight),
    Math.min(bottom, oldBottom),
  ];
}

/** The visible box in canvas pixels, held to the surface; an empty box has no area. */
export function clipPixels(object: ContextObject): Bounds {
  const { width, height } = object.canvas.canvas;
  const [left, top, right, bottom] = object.clip ?? [0, 0, width, height];
  return [Math.max(0, left), Math.max(0, top), Math.min(width, right), Math.min(height, bottom)];
}

/** The visible box in user space as [x, y, width, height], or undefined when nothing shows. */
export function clipUserRect(object: ContextObject): [number, number, number, number] | undefined {
  const [left, top, right, bottom] = clipPixels(object);
  if (right <= left || bottom <= top) return undefined;
  return applyToRect(invert(canvasMatrix(object.canvas)), [left, top, right - left, bottom - top]);
}

export function clipImports(objects: QuartzObjects): Imports {
  const clipRects = (pointer: number, rects: readonly Rect[]) => {
    const object = objects.context(pointer);
    if (!object) return;
    const path = new Path2D();
    for (const [x, y, width, height] of rects) path.rect(x, y, width, height);
    object.canvas.clip(rememberPath(path, rects.flatMap(rectangle)));
    const boxes = rects.map(([x, y, width, height]) =>
      deviceBounds(object.canvas, x, y, width, height),
    );
    intersectClip(object, unionEdges(boxes) ?? [0, 0, 0, 0]);
  };
  return {
    _CGContextClipToRect: (a) =>
      clipRects(a(Argument.Context), rectChunks(floatWords(a, Argument.Rects, RECT_FLOATS))),
    _CGContextClipToRects: (a) => {
      const count = a(Argument.Count);
      const values =
        a(Argument.Rects) && count ? objects.floats(a(Argument.Rects), count * RECT_FLOATS) : [];
      clipRects(a(Argument.Context), rectChunks(values));
    },
    _CGContextEOClip: (a) => {
      const object = objects.context(a(Argument.Context));
      if (!object) return;
      object.canvas.clip("evenodd");
      object.canvas.beginPath();
      intersectClip(object, pathBox(object));
      object.path = [];
      object.bounds = null;
    },
    _CGContextGetClipBoundingBox: (a) => {
      const object = objects.context(a(Stret.Context));
      const rect = object && clipUserRect(object);
      return storeFloats(objects.cpu, a(Stret.Destination), rect ?? NULL_RECT);
    },
  };
}

function pathBox(object: ContextObject): Edges {
  return object.bounds ?? [0, 0, 0, 0];
}
