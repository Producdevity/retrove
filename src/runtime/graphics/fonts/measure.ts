import { createRaster, type RasterContext } from "../core-graphics/bitmap-context";
import { glyphAdvances, glyphBoxes, type GlyphBox } from "../core-graphics/font-metrics";
import type { Face } from "../core-text/faces";
import { glyphText } from "./glyphs";

export interface TextMeasurer {
  /** The advance of `text` in a canvas font. */
  width(css: string, text: string): number;
  /** The x, y, width and height of the ink of `text`, y upwards from the baseline. */
  ink(css: string, text: string): GlyphBox;
}
/** Measures with a canvas of its own, made on first use. */
export function canvasMeasurer(): TextMeasurer {
  let canvas: RasterContext | undefined;
  const metrics = (css: string, text: string): TextMetrics => {
    canvas ??= createRaster(1, 1);
    canvas.font = css;
    return canvas.measureText(text);
  };
  return {
    width: (css, text) => metrics(css, text).width,
    ink(css, text) {
      const {
        actualBoundingBoxLeft: left,
        actualBoundingBoxRight: right,
        actualBoundingBoxAscent: top,
        actualBoundingBoxDescent: bottom,
      } = metrics(css, text);
      return right + left > 0 && top + bottom > 0
        ? [-left, -bottom, right + left, top + bottom]
        : [0, 0, 0, 0];
    },
  };
}
/** A size at which canvas hinting and rounding no longer show. */
const MEASURE_SIZE = 1000;

/** Glyph advances as shares of the point size; undefined when a glyph does not exist. */
export function faceAdvances(
  face: Face,
  glyphs: readonly number[],
  measure: TextMeasurer,
): number[] | undefined {
  const advances = face.bytes && glyphAdvances(face.bytes, glyphs);
  if (advances) return advances.map((advance) => advance / face.unitsPerEm);
  if (glyphs.some((glyph) => glyph && !face.glyphs.has(glyph))) return undefined;
  const css = face.css(MEASURE_SIZE);
  return glyphs.map((glyph) => measure.width(css, glyphText(face.glyphs, [glyph])) / MEASURE_SIZE);
}
/** Glyph boxes as shares of the point size; undefined when a glyph does not exist. */
export function faceBoxes(
  face: Face,
  glyphs: readonly number[],
  measure: TextMeasurer,
): GlyphBox[] | undefined {
  const boxes = face.bytes && glyphBoxes(face.bytes, glyphs);
  const scale = ([x, y, width, height]: GlyphBox, unit: number): GlyphBox => [
    x / unit,
    y / unit,
    width / unit,
    height / unit,
  ];
  if (boxes) return boxes.map((box) => scale(box, face.unitsPerEm));
  if (glyphs.some((glyph) => glyph && !face.glyphs.has(glyph))) return undefined;
  const css = face.css(MEASURE_SIZE);
  return glyphs.map((glyph) =>
    scale(measure.ink(css, glyphText(face.glyphs, [glyph])), MEASURE_SIZE),
  );
}
