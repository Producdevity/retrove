import type { Imports } from "./context-calls";
import { intersectClip } from "./context-clip";
import { deviceBounds } from "./context-raster";
import { coverage } from "./image-masks";
import { ImageComponents } from "./image-metadata";
import { rectangle } from "./path-shapes";
import { rememberPath } from "./remembered-paths";
import { quartzPixels, type DecodedImage } from "./quartz-images";
import { floatWords, type QuartzObjects } from "./quartz-objects";
import { RECT_FLOATS, unionEdges, type Rect } from "./rect-lists";

const Argument = { Context: 0, Rect: 1, Mask: 5 } as const;
/** Mask pixels at or above this coverage stay visible: canvas clips have hard edges. */
const VISIBLE = 0.5;

/** The runs of visible mask pixels as user-space rectangles, mask row 0 at the top of `rect`. */
export function maskRects(mask: DecodedImage, rect: Rect): Rect[] {
  const [x, y, width, height] = rect;
  const left = Math.min(x, x + width),
    bottom = Math.min(y, y + height);
  const cellWidth = Math.abs(width) / mask.width,
    cellHeight = Math.abs(height) / mask.height;
  const runs: Rect[] = [];
  for (let row = 0; row < mask.height; row++) {
    const top = bottom + Math.abs(height) - (row + 1) * cellHeight;
    let start = -1;
    for (let column = 0; column <= mask.width; column++) {
      const shown =
        column < mask.width &&
        coverage(mask, (row * mask.width + column) * ImageComponents.RGBA) >= VISIBLE;
      if (shown && start < 0) start = column;
      if (!shown && start >= 0) {
        runs.push([left + start * cellWidth, top, (column - start) * cellWidth, cellHeight]);
        start = -1;
      }
    }
  }
  return runs;
}

/** CGContextClipToMask and CGContextResetClip. */
export function clipMaskImports(objects: QuartzObjects): Imports {
  return {
    _CGContextClipToMask: (a) => {
      const object = objects.context(a(Argument.Context));
      const mask = quartzPixels(objects, a(Argument.Mask));
      const [x = 0, y = 0, width = 0, height = 0] = floatWords(a, Argument.Rect, RECT_FLOATS);
      if (!object || !mask || !width || !height) return;
      const path = new Path2D();
      const runs = maskRects(mask, [x, y, width, height]);
      for (const [left, top, runWidth, runHeight] of runs)
        path.rect(left, top, runWidth, runHeight);
      object.canvas.clip(rememberPath(path, runs.flatMap(rectangle)));
      const boxes = runs.map(([left, top, runWidth, runHeight]) =>
        deviceBounds(object.canvas, left, top, runWidth, runHeight),
      );
      intersectClip(object, unionEdges(boxes) ?? [0, 0, 0, 0]);
    },
    _CGContextResetClip: (a) => {
      const object = objects.context(a(Argument.Context));
      const reset: unknown = object && Reflect.get(object.canvas, "resetClip");
      if (!object || typeof reset !== "function") return;
      Reflect.apply(reset, object.canvas, []);
      object.clip = null;
    },
  };
}
