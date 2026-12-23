import { canvasFont } from "../fonts";
import type { Line, Piece, Style } from "./layout";
import { TextAlignment } from "../text-layout";

type Canvas = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
const HALF = 2;
const UNDERLINE_OFFSET = 0.12;
const STRIKE_OFFSET = 0.3;
const RULE_WIDTH = 0.07;

export function measureWith(context: Canvas): (text: string, style: Style) => number {
  return (text, style) => {
    if (style.attachment) return style.attachment.width * text.length;
    context.font = canvasFont(style.font);
    return context.measureText(text).width + style.kern * text.length;
  };
}

/** Where a line starts within `width`. */
export function lineLeft(line: Line, width: number): number {
  const spare = width - line.inset - line.width;
  if (line.alignment === TextAlignment.Center) return line.x + spare / HALF;
  return line.alignment === TextAlignment.Right ? line.x + spare : line.x;
}
/** The text of a piece, filled, outlined or both. */
function drawText(context: Canvas, { text, style }: Piece, left: number, base: number): void {
  const { stroke, font } = style;
  // Browsers without letterSpacing draw kerned text at its natural width.
  if (style.kern && "letterSpacing" in context) context.letterSpacing = `${style.kern}px`;
  context.fillStyle = style.color;
  if (!stroke || stroke.width < 0) context.fillText(text, left, base);
  if (!stroke) return;
  context.strokeStyle = stroke.color;
  context.lineWidth = Math.abs(stroke.width) * font.size;
  context.lineJoin = "round";
  context.strokeText(text, left, base);
}
/** One piece with its background, shadow and rules; `top` is the top of its line. */
function drawPiece(context: Canvas, piece: Piece, line: Line, left: number, top: number): void {
  const { style } = piece,
    base = top + line.baseline - style.baseline;
  context.font = canvasFont(style.font);
  if (style.background) {
    context.fillStyle = style.background;
    context.fillRect(left, top, piece.width, line.height);
  }
  if (style.attachment) {
    const { draw, y, height, width } = style.attachment;
    for (let index = 0; index < piece.length; index++)
      draw?.(context, left + index * width, base - y - height);
    return;
  }
  context.save();
  if (style.shadow) {
    context.shadowColor = style.shadow.color;
    context.shadowOffsetX = style.shadow.dx;
    context.shadowOffsetY = -style.shadow.dy;
    context.shadowBlur = style.shadow.blur;
  }
  if (piece.text !== "\t") drawText(context, piece, left, base);
  context.restore();
  for (const [active, offset] of [
    [style.underline, UNDERLINE_OFFSET],
    [style.strikethrough, -STRIKE_OFFSET],
  ] as const) {
    if (!active) continue;
    context.fillStyle = style.color;
    context.fillRect(
      ...([left, base + offset * style.font.size, piece.width] as const),
      Math.max(1, RULE_WIDTH * style.font.size),
    );
  }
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
    for (const line of lines) {
      let left = x + lineLeft(line, width);
      for (const piece of line.pieces) {
        drawPiece(context, piece, line, left, y + line.top);
        left += piece.width;
      }
    }
  } finally {
    context.restore();
  }
}
