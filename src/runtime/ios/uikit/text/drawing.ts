import { canvasFont } from "../fonts";
import type { Line, Style } from "./layout";
import { TextAlignment } from "../text-layout";

type Canvas = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
const HALF = 2;
const UNDERLINE_OFFSET = 0.12;
const STRIKE_OFFSET = 0.3;
const RULE_WIDTH = 0.07;

export function measureWith(context: Canvas): (text: string, style: Style) => number {
  return (text, style) => {
    context.font = canvasFont(style.font);
    return context.measureText(text).width + style.kern * text.length;
  };
}

function alignedOffset(line: Line, width: number): number {
  if (line.alignment === TextAlignment.Center) return (width - line.width) / HALF;
  return line.alignment === TextAlignment.Right ? width - line.width : 0;
}

/** Draws laid-out lines with their top-left at (x, y), each aligned within `width`. */
export function drawLines(
  context: Canvas,
  lines: readonly Line[],
  x: number,
  y: number,
  width: number,
): void {
  context.save();
  try {
    context.textBaseline = "alphabetic";
    context.textAlign = "left";
    let top = y;
    for (const line of lines) {
      let left = x + alignedOffset(line, width);
      for (const piece of line.pieces) {
        const { style } = piece,
          base = top + line.baseline - style.baseline;
        context.font = canvasFont(style.font);
        if (style.background) {
          context.fillStyle = style.background;
          context.fillRect(left, top, piece.width, line.height);
        }
        context.save();
        if (style.shadow) {
          context.shadowColor = style.shadow.color;
          context.shadowOffsetX = style.shadow.dx;
          context.shadowOffsetY = -style.shadow.dy;
          context.shadowBlur = style.shadow.blur;
        }
        context.fillStyle = style.color;
        context.fillText(piece.text, left, base);
        context.restore();
        for (const [active, offset] of [
          [style.underline, UNDERLINE_OFFSET],
          [style.strikethrough, -STRIKE_OFFSET],
        ] as const)
          if (active) {
            context.fillStyle = style.color;
            context.fillRect(
              left,
              base + offset * style.font.size,
              piece.width,
              Math.max(1, RULE_WIDTH * style.font.size),
            );
          }
        left += piece.width;
      }
      top += line.height;
    }
  } finally {
    context.restore();
  }
}
