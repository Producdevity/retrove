import { defaultFace, systemFace, type Face } from "./faces";

export { FontTrait } from "./faces";
export interface CtFont {
  readonly face: Face;
  readonly postScript: string;
  readonly family: string;
  readonly fullName: string;
  readonly size: number;
  readonly ascent: number;
  readonly descent: number;
  readonly leading: number;
  readonly unitsPerEm: number;
  readonly capHeight: number;
  readonly xHeight: number;
  readonly box: readonly [number, number, number, number];
  readonly traits: number;
  /** Extra line space above the baseline, in points. */
  readonly lineGap: number;
}
export const DEFAULT_FONT_NAME = "Helvetica";
export const DEFAULT_FONT_SIZE = 12;
/** Keeps a gap that is a whole number of points from rounding up. */
const GAP_TOLERANCE = 1e-6;

/** A face scaled to `size` points; 12 points when the size is not positive. */
export function scaledFont(face: Face, size: number): CtFont {
  const points = size > 0 ? size : DEFAULT_FONT_SIZE;
  const { postScript, family, fullName, unitsPerEm, traits } = face;
  const [x, y, width, height] = face.box;
  return {
    ...{ face, postScript, family, fullName, unitsPerEm, traits },
    size: points,
    ascent: face.ascent * points,
    descent: face.descent * points,
    leading: face.leading * points,
    capHeight: face.capHeight * points,
    xHeight: face.xHeight * points,
    box: [x * points, y * points, width * points, height * points],
    lineGap: Math.ceil(face.gapRatio * points - GAP_TOLERANCE),
  };
}
/** The face CTFontCreateWithName finds for a name, scaled to `size`; Helvetica stands in for unknown names. */
export function createFont(name: string, size: number, installed?: Face): CtFont | undefined {
  const face = installed ?? systemFace(name) ?? defaultFace;
  return face && scaledFont(face, size);
}
/** A canvas font shorthand that draws and measures `font`. */
export const cssFont = (font: Pick<CtFont, "face" | "size">): string => font.face.css(font.size);
