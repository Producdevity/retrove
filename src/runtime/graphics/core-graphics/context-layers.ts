import { createRaster, type RasterContext } from "./bitmap-context";
import type { Imports } from "./context-calls";
import { clipUserRect } from "./context-clip";
import { deviceBounds } from "./context-raster";
import { quartzPixels } from "./quartz-images";
import { floatWords, type ContextObject, type QuartzObjects } from "./quartz-objects";
import { drawRasterImage } from "./bitmap-context";

const RECT_FLOATS = 4;
/** Tiles drawn per call at most, so a tiny tile over a huge clip cannot stall the page. */
const MAX_TILES = 20000;
const Rect = { Context: 0, First: 1, Image: 5 } as const;

/** The drawing state a fresh surface needs to continue where `from` left off. */
export function copyState(from: RasterContext, to: RasterContext): void {
  to.setTransform(from.getTransform());
  to.fillStyle = from.fillStyle;
  to.strokeStyle = from.strokeStyle;
  to.lineWidth = from.lineWidth;
  to.lineCap = from.lineCap;
  to.lineJoin = from.lineJoin;
  to.miterLimit = from.miterLimit;
  to.lineDashOffset = from.lineDashOffset;
  to.setLineDash(from.getLineDash());
  to.font = from.font;
  to.imageSmoothingEnabled = from.imageSmoothingEnabled;
  to.imageSmoothingQuality = from.imageSmoothingQuality;
}

function beginLayer(object: ContextObject): void {
  const parent = object.canvas,
    { width, height } = parent.canvas;
  const layer = object.newLayer?.() ?? createRaster(width, height);
  copyState(parent, layer);
  object.layers.push({ parent, saves: object.saves });
  object.canvas = layer;
}

/** Composites the layer onto its parent through the parent's alpha, shadow and blend mode. */
function endLayer(object: ContextObject, area?: readonly [number, number, number, number]): void {
  const entry = object.layers.pop();
  if (!entry) return;
  const { parent } = entry,
    layer = object.canvas;
  object.canvas = parent;
  object.saves = entry.saves;
  object.bitmap?.refresh();
  parent.save();
  try {
    parent.setTransform(1, 0, 0, 1, 0, 0);
    if (area) {
      const [left, top, right, bottom] = area;
      parent.drawImage(
        layer.canvas,
        left,
        top,
        right - left,
        bottom - top,
        left,
        top,
        right - left,
        bottom - top,
      );
    } else parent.drawImage(layer.canvas, 0, 0);
  } finally {
    parent.restore();
  }
  object.bitmap?.commit();
}

/** Transparency layers and tiled image drawing. */
export function contextLayerImports(objects: QuartzObjects): Imports {
  const areas = new WeakMap<ContextObject, readonly [number, number, number, number]>();
  return {
    _CGContextBeginTransparencyLayer: (a) => {
      const object = objects.context(a(Rect.Context));
      if (object) beginLayer(object);
    },
    _CGContextBeginTransparencyLayerWithRect: (a) => {
      const object = objects.context(a(Rect.Context));
      if (!object) return;
      const [x = 0, y = 0, width = 0, height = 0] = floatWords(a, Rect.First, RECT_FLOATS);
      areas.set(object, deviceBounds(object.canvas, x, y, width, height));
      beginLayer(object);
    },
    _CGContextEndTransparencyLayer: (a) => {
      const object = objects.context(a(Rect.Context));
      if (!object) return;
      endLayer(object, areas.get(object));
      areas.delete(object);
    },
    _CGContextDrawTiledImage: (a) => {
      const object = objects.context(a(Rect.Context)),
        image = quartzPixels(objects, a(Rect.Image));
      if (!object || !image) return;
      const [x = 0, y = 0, width = 0, height = 0] = floatWords(a, Rect.First, RECT_FLOATS);
      const clip = clipUserRect(object);
      if (!clip || !(width > 0) || !(height > 0)) return;
      const [clipX, clipY, clipWidth, clipHeight] = clip;
      const first = Math.floor((clipX - x) / width),
        last = Math.ceil((clipX + clipWidth - x) / width),
        bottom = Math.floor((clipY - y) / height),
        top = Math.ceil((clipY + clipHeight - y) / height);
      if ((last - first) * (top - bottom) > MAX_TILES) return;
      objects.paint(a(Rect.Context), (canvas) => {
        for (let column = first; column < last; column++)
          for (let row = bottom; row < top; row++)
            drawRasterImage(canvas, image, x + column * width, y + row * height, width, height);
      });
    },
  };
}
