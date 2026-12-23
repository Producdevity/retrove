import type { Font } from "../fonts";
import { LineFlow } from "./line-flow";

export interface Shadow {
  readonly dx: number;
  readonly dy: number;
  readonly blur: number;
  readonly color: string;
}
type Canvas = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
/** What stands in the text for an object replacement character. */
export interface Attachment {
  readonly width: number;
  readonly height: number;
  /** The bottom edge above the baseline. */
  readonly y: number;
  readonly draw?: ((context: Canvas, x: number, top: number) => void) | undefined;
}
/** NSTextAlignment: where the text after a tab stands at its stop. */
export interface TabStop {
  readonly location: number;
  readonly alignment: number;
}
export interface ParagraphLayout {
  readonly firstIndent: number;
  readonly headIndent: number;
  /** From the leading edge when positive, from the trailing edge otherwise. */
  readonly tailIndent: number;
  readonly heightMultiple: number;
  readonly before: number;
  readonly after: number;
  /** Undefined for the default stops. */
  readonly tabs: readonly TabStop[] | undefined;
  readonly tabInterval: number;
}
export interface Style {
  readonly font: Font;
  readonly color: string;
  readonly background: string | undefined;
  readonly underline: boolean;
  readonly strikethrough: boolean;
  readonly kern: number;
  readonly baseline: number;
  readonly shadow: Shadow | undefined;
  readonly alignment: number;
  readonly lineBreak: number;
  readonly lineSpacing: number;
  readonly minimumLineHeight: number;
  readonly maximumLineHeight: number;
  readonly paragraph?: ParagraphLayout | undefined;
  readonly attachment?: Attachment | undefined;
  /** An outline as a share of the font size; the text is filled too when it is negative. */
  readonly stroke?: { readonly width: number; readonly color: string } | undefined;
}
export interface StyledRun {
  readonly start: number;
  readonly length: number;
  readonly style: Style;
}
export interface Piece {
  readonly text: string;
  readonly style: Style;
  readonly width: number;
  /** The characters it shows; an ellipsis shows none. */
  readonly start: number;
  readonly length: number;
}
export interface Line {
  readonly pieces: readonly Piece[];
  readonly width: number;
  readonly height: number;
  /** Distance from the top of the line to its baseline. */
  readonly baseline: number;
  readonly alignment: number;
  /** Where its characters start, and how many there are with the break that ends the line. */
  readonly start: number;
  readonly length: number;
  /** From the top of the text. */
  readonly top: number;
  /** The space above and below that belongs to the line. */
  readonly before: number;
  readonly after: number;
  /** Where the line may start, and how much narrower than the whole width it is. */
  readonly x: number;
  readonly inset: number;
  /** The characters an ellipsis stands for. */
  readonly hidden?: readonly [number, number] | undefined;
}
/** The part of a line's height that text may fill. */
export interface Fragment {
  readonly x: number;
  readonly y: number;
  readonly width: number;
}
export interface LayoutOptions {
  readonly width: number;
  readonly maximumLines: number;
  /** The line break mode that cuts the last line when text is left over. */
  readonly truncation?: number | undefined;
  /** Finds room for a line at or below a height; undefined when there is none left. */
  readonly fragment?:
    | ((y: number, height: number, start: number) => Fragment | undefined)
    | undefined;
}
export type Measure = (text: string, style: Style) => number;

const PARAGRAPH_BREAK = /\r\n|[\n\r\u2028\u2029]/g;

/** Greedy wrapping of styled text into placed lines; text that ends in a break has an empty last line. */
export function layoutAttributed(
  text: string,
  runs: readonly StyledRun[],
  options: LayoutOptions,
  measure: Measure,
): Line[] {
  if (!runs.length) return [];
  const flow = new LineFlow(text, runs, options, measure);
  let start = 0;
  for (const { index, 0: ending } of text.matchAll(PARAGRAPH_BREAK)) {
    if (flow.full) break;
    flow.paragraph(start, index, index + ending.length);
    start = index + ending.length;
  }
  if (!flow.full) flow.paragraph(start, text.length, text.length);
  return flow.finish();
}

export function layoutSize(lines: readonly Line[]): [number, number] {
  const last = lines.at(-1);
  return [
    Math.max(0, ...lines.map((line) => line.x + line.width)),
    last ? last.top + last.height : 0,
  ];
}
