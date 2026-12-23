import { TextMode, type TextCanvas, type TextState } from "../core-graphics/text";
import { cssFont } from "./fonts";
import type { LinePiece, Rgba, TextRun } from "./layout";
import { visibleText } from "./pieces";

const COLOR_MAXIMUM = 255;
const TWICE = 2;
const BLACK: Rgba = [0, 0, 0, 1];
/** CTUnderlineStyle; the bits above the mask are dash patterns, drawn solid. */
const UnderlineStyle = { Thick: 2, Double: 9, Mask: 0xff } as const;
/** Shares of the font size: the top of the rule below the baseline and its height. */
export const UNDERLINE_OFFSET = 0.075;
export const UNDERLINE_THICKNESS = 0.05;

function cssColor([red, green, blue, alpha]: Rgba): string {
  const channel = (value: number) => Math.round(value * COLOR_MAXIMUM);
  return `rgba(${channel(red)}, ${channel(green)}, ${channel(blue)}, ${alpha})`;
}

/** Browsers without letterSpacing draw kerned text at its natural width. */
function spaceLetters(canvas: TextCanvas, kern: number): void {
  if ("letterSpacing" in canvas) canvas.letterSpacing = `${kern}px`;
}
function outline(canvas: TextCanvas, { stroke, color, font }: TextRun, text: string, x: number) {
  if (!stroke) return;
  canvas.save();
  canvas.strokeStyle = cssColor(stroke.color ?? color ?? BLACK);
  canvas.lineWidth = Math.abs(stroke.width) * font.size;
  canvas.strokeText(text, x, 0);
  canvas.restore();
}
/** The rules under a run, in the color of its text unless they have their own. */
function underline(canvas: TextCanvas, run: TextRun, x: number, width: number): void {
  const style = (run.underline?.style ?? 0) & UnderlineStyle.Mask;
  if (!run.underline || !style) return;
  const color = run.underline.color ?? run.color,
    thickness = run.font.size * UNDERLINE_THICKNESS * (style === UnderlineStyle.Thick ? TWICE : 1),
    top = run.font.size * UNDERLINE_OFFSET;
  if (color) canvas.fillStyle = cssColor(color);
  canvas.fillRect(x, top, width, thickness);
  if (style === UnderlineStyle.Double)
    canvas.fillRect(x, top + thickness * TWICE, width, thickness);
}

/** Draws the pieces of a line with its baseline start at (x, y) in the text space of `state`. */
export function drawLine(
  canvas: TextCanvas,
  pieces: readonly LinePiece[],
  state: Pick<TextState, "matrix" | "mode">,
  x: number,
  y: number,
): void {
  if (state.mode === TextMode.Invisible) return;
  canvas.save();
  try {
    canvas.textAlign = "left";
    canvas.textBaseline = "alphabetic";
    // Quartz text space is y-up; canvas glyphs are y-down.
    canvas.translate(x, y);
    canvas.transform(...state.matrix, 0, 0);
    canvas.scale(1, -1);
    let cursor = 0;
    for (const piece of pieces) {
      const { run, width } = piece;
      if (run.delegate || piece.tab) {
        underline(canvas, run, cursor, width);
        cursor += width;
        continue;
      }
      spaceLetters(canvas, run.kern ?? 0);
      const value = visibleText(piece.text);
      canvas.font = cssFont(run.font);
      if (run.color) canvas.fillStyle = cssColor(run.color);
      const fills = !run.stroke || run.stroke.width < 0;
      if (fills && (state.mode === TextMode.Fill || state.mode === TextMode.FillStroke))
        canvas.fillText(value, cursor, 0);
      if (state.mode === TextMode.Stroke || state.mode === TextMode.FillStroke)
        canvas.strokeText(value, cursor, 0);
      else if (run.stroke) outline(canvas, run, value, cursor);
      underline(canvas, run, cursor, width);
      cursor += piece.width;
    }
  } finally {
    canvas.restore();
  }
}
