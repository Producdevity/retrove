import {
  createRaster,
  type RasterContext,
  type RasterImage,
} from "../../core-graphics/bitmap-context";
import { concat, type AffineTransform } from "../../core-graphics/affine";
import { copyState } from "../../core-graphics/context-layers";
import { canvasMatrix } from "../../core-graphics/tracked-path";
import { visiblePart } from "./operators";

const CHANNELS = 4;
/** Pixels per point of drawing that has no operators. */
const FINE = 2;
const MAX_SIDE = 4096;

/**
 * What `draw` draws on a finer copy of the canvas: the part it touched, and where the image's
 * columns, rows and corner are in canvas pixels. Undefined when nothing shows.
 */
export function finePicture(
  own: RasterContext,
  [width, height]: readonly [number, number],
  draw: (canvas: RasterContext) => void,
): { readonly image: RasterImage; readonly frame: AffineTransform } | undefined {
  const scale = Math.min(FINE, MAX_SIDE / Math.max(width, height)),
    across = Math.ceil(width * scale),
    down = Math.ceil(height * scale),
    canvas = createRaster(across, down);
  copyState(own, canvas);
  canvas.textAlign = own.textAlign;
  canvas.textBaseline = own.textBaseline;
  canvas.shadowColor = own.shadowColor;
  canvas.shadowBlur = own.shadowBlur * scale;
  canvas.shadowOffsetX = own.shadowOffsetX * scale;
  canvas.shadowOffsetY = own.shadowOffsetY * scale;
  canvas.setTransform(...concat(canvasMatrix(own), [scale, 0, 0, scale, 0, 0]));
  draw(canvas);
  const { data } = canvas.getImageData(0, 0, across, down),
    part = visiblePart({ width: across, height: down, rgba: data });
  if (!part) return undefined;
  const [left, top, columns, rows] = part,
    rgba = new Uint8ClampedArray(columns * rows * CHANNELS);
  for (let row = 0; row < rows; row++) {
    const from = ((top + row) * across + left) * CHANNELS;
    rgba.set(data.subarray(from, from + columns * CHANNELS), row * columns * CHANNELS);
  }
  return {
    image: { width: columns, height: rows, rgba },
    frame: [columns / scale, 0, 0, rows / scale, left / scale, top / scale],
  };
}
