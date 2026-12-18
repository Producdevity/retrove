import type { Font } from "./fonts";

/** Vertical metrics as a share of the point size, per kind of face. */
interface Metrics {
  readonly ascender: number;
  readonly descender: number;
  readonly capHeight: number;
  readonly xHeight: number;
}
const SANS: Metrics = { ascender: 0.952, descender: -0.213, capHeight: 0.714, xHeight: 0.517 };
const SERIF: Metrics = { ascender: 0.891, descender: -0.216, capHeight: 0.662, xHeight: 0.45 };
const MONOSPACE: Metrics = { ascender: 0.627, descender: -0.373, capHeight: 0.571, xHeight: 0.426 };

function metrics(font: Font): Metrics {
  if (font.family.includes("monospace")) return MONOSPACE;
  return font.family.includes("serif") && !font.family.includes("sans-serif") ? SERIF : SANS;
}
export const fontAscender = (font: Font): number => metrics(font).ascender * font.size;
export const fontDescender = (font: Font): number => metrics(font).descender * font.size;
export const fontCapHeight = (font: Font): number => metrics(font).capHeight * font.size;
export const fontXHeight = (font: Font): number => metrics(font).xHeight * font.size;
