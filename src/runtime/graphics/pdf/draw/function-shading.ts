import { applyToRect, invert } from "../../core-graphics/affine";
import { drawRasterImage, type RasterContext } from "../../core-graphics/bitmap-context";
import { ImageComponents } from "../../core-graphics/image-metadata";
import { canvasMatrix } from "../../core-graphics/tracked-path";
import type { PdfDocument } from "../file/document";
import type { Fields } from "../file/objects";
import type { ColorSpace } from "./color-spaces";
import { createFunctions, matrixOf } from "./functions";

/** Colors worked out for one shading at most; larger areas are scaled up. */
const MAX_SAMPLES = 0x4_0000;
const HALF = 0.5;
const COLOR_MAXIMUM = 255;
const UNIT = [0, 1, 0, 1];

/** Paints a shading whose color is a function of the place, by asking for it pixel by pixel. */
export function paintFunctionShading(
  canvas: RasterContext,
  document: PdfDocument,
  fields: Fields,
  space: ColorSpace,
): void {
  const source = fields.entry("Function"),
    convert = source && createFunctions(document, source);
  if (!convert) return;
  canvas.transform(...matrixOf(document, fields.get("Matrix")));
  const matrix = canvasMatrix(canvas),
    { width: across, height: down } = canvas.canvas;
  const [seenX, seenY, seenWidth, seenHeight] = applyToRect(invert(matrix), [0, 0, across, down]);
  const [low = 0, high = 1, bottom = 0, top = 1] = fields.numbers("Domain") ?? UNIT;
  const left = Math.max(low, seenX),
    base = Math.max(bottom, seenY),
    wide = Math.min(high, seenX + seenWidth) - left,
    tall = Math.min(top, seenY + seenHeight) - base;
  if (!(wide > 0) || !(tall > 0)) return;
  const [a, b, c, d] = matrix,
    pixelsX = wide * Math.hypot(a, b),
    pixelsY = tall * Math.hypot(c, d);
  const shrink = Math.min(1, Math.sqrt(MAX_SAMPLES / (pixelsX * pixelsY || 1)));
  const width = Math.min(MAX_SAMPLES, Math.max(1, Math.ceil(pixelsX * shrink))),
    height = Math.min(Math.ceil(MAX_SAMPLES / width), Math.max(1, Math.ceil(pixelsY * shrink)));
  const rgba = new Uint8ClampedArray(width * height * ImageComponents.RGBA);
  let at = 0;
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const x = left + ((column + HALF) / width) * wide,
        y = base + (1 - (row + HALF) / height) * tall;
      for (const value of space.rgb(convert([x, y]))) rgba[at++] = value * COLOR_MAXIMUM;
      rgba[at++] = COLOR_MAXIMUM;
    }
  drawRasterImage(canvas, { width, height, rgba }, left, base, wide, tall);
}
