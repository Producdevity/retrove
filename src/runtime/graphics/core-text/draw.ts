import { TextMode, type TextCanvas, type TextState } from "../core-graphics/text";
import { cssFont } from "./fonts";
import { visibleText, type Rgba, type TextLine } from "./layout";

export interface DrawableLine {
  readonly line: TextLine;
  /** The text the line's offsets refer to. */
  readonly text: string;
}
const COLOR_MAXIMUM = 255;

function cssColor([red, green, blue, alpha]: Rgba): string {
  const channel = (value: number) => Math.round(value * COLOR_MAXIMUM);
  return `rgba(${channel(red)}, ${channel(green)}, ${channel(blue)}, ${alpha})`;
}

/** Draws a line with its baseline start at (x, y) in the text space of `state`. */
export function drawLine(
  canvas: TextCanvas,
  item: DrawableLine,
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
    for (const piece of item.line.pieces) {
      const value = visibleText(item.text.slice(piece.start, piece.end));
      canvas.font = cssFont(piece.run.font);
      if (piece.run.color) canvas.fillStyle = cssColor(piece.run.color);
      if (state.mode === TextMode.Fill || state.mode === TextMode.FillStroke)
        canvas.fillText(value, cursor, 0);
      if (state.mode === TextMode.Stroke || state.mode === TextMode.FillStroke)
        canvas.strokeText(value, cursor, 0);
      cursor += piece.width;
    }
  } finally {
    canvas.restore();
  }
}
