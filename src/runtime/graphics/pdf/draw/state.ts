import type { RasterContext } from "../../core-graphics/bitmap-context";
import type { PdfFont } from "../fonts/font";
import { BLACK, GRAY, type ColorSpace, type Rgb } from "./color-spaces";

/** Fills the clip of a canvas with a pattern. */
export type PatternPainter = (canvas: RasterContext) => void;
/** A color, or a pattern with the color an uncolored one is painted in. */
export interface PaintStyle {
  readonly space: ColorSpace;
  readonly color: Rgb;
  readonly pattern?: PatternPainter | undefined;
}
export interface TextState {
  readonly font: PdfFont | undefined;
  readonly size: number;
  readonly mode: number;
  readonly characterSpacing: number;
  readonly wordSpacing: number;
  /** Horizontal scaling as a share. */
  readonly stretch: number;
  readonly leading: number;
  readonly rise: number;
}
/** The graphics state that the canvas does not keep itself; replaced whole, never changed. */
export interface GraphicsState {
  readonly fill: PaintStyle;
  readonly stroke: PaintStyle;
  readonly fillAlpha: number;
  readonly strokeAlpha: number;
  readonly blend: GlobalCompositeOperation | undefined;
  /** A surface whose alpha limits everything that is painted. */
  readonly mask: RasterContext | undefined;
  readonly text: TextState;
  readonly lineWidth: number;
}
const PLAIN: PaintStyle = { space: GRAY, color: BLACK };
export const INITIAL_STATE: GraphicsState = {
  fill: PLAIN,
  stroke: PLAIN,
  fillAlpha: 1,
  strokeAlpha: 1,
  blend: undefined,
  mask: undefined,
  lineWidth: 1,
  text: {
    font: undefined,
    size: 1,
    mode: 0,
    characterSpacing: 0,
    wordSpacing: 0,
    stretch: 1,
    leading: 0,
    rise: 0,
  },
};
