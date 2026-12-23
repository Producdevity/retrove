import type { CtFont } from "../core-text/fonts";

export type TextCanvas = Pick<
  CanvasRenderingContext2D,
  | "font"
  | "fillStyle"
  | "strokeStyle"
  | "lineWidth"
  | "letterSpacing"
  | "fillRect"
  | "measureText"
  | "fillText"
  | "strokeText"
  | "save"
  | "restore"
  | "translate"
  | "scale"
  | "transform"
  | "textBaseline"
  | "textAlign"
>;
export interface TextState {
  font: number;
  size: number;
  mode: number;
  x: number;
  y: number;
  /** The a, b, c, d of the text matrix; its translation is the text position. */
  matrix: [number, number, number, number];
  /** Extra advance after every character, from CGContextSetCharacterSpacing. */
  spacing: number;
  /** The face chosen by CGContextSelectFont; cleared when a CGFont is set. */
  selected: CtFont | undefined;
}
export const TextMode = { Fill: 0, Stroke: 1, FillStroke: 2, Invisible: 3 } as const;

type Paint = (context: number, draw: (canvas: TextCanvas) => void) => boolean;
export interface TextPiece {
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

/** Runs `draw` with the canvas in the text space of `text`, turned for y-down glyphs. */
function inTextSpace(
  canvas: TextCanvas,
  text: TextState,
  font: string,
  draw: (show: (piece: string, x: number, y: number) => void) => void,
): void {
  canvas.save();
  try {
    canvas.font = font;
    canvas.textAlign = "left";
    canvas.textBaseline = "alphabetic";
    // Quartz text space is y-up with an identity text matrix; canvas glyphs are y-down.
    canvas.translate(text.x, text.y);
    canvas.transform(...text.matrix, 0, 0);
    canvas.scale(1, -1);
    draw((piece, x, y) => {
      if (text.mode === TextMode.Fill || text.mode === TextMode.FillStroke)
        canvas.fillText(piece, x, y);
      if (text.mode === TextMode.Stroke || text.mode === TextMode.FillStroke)
        canvas.strokeText(piece, x, y);
    });
  } finally {
    canvas.restore();
  }
}
/** Draws `value` at the text position and advances the position by its width plus the spacing. */
export function drawText(
  paint: Paint,
  context: number,
  text: TextState,
  value: string,
  font: string,
): void {
  paint(context, (canvas) => {
    let advance = 0;
    inTextSpace(canvas, text, font, (show) => {
      for (const piece of text.spacing ? Array.from(value) : [value]) {
        show(piece, advance, 0);
        advance += canvas.measureText(piece).width + text.spacing;
      }
    });
    const [a, b] = text.matrix;
    text.x += a * advance;
    text.y += b * advance;
  });
}
/** Draws each piece at its own place in text space; the text position stays where it is. */
export function drawPieces(
  paint: Paint,
  context: number,
  text: TextState,
  pieces: readonly TextPiece[],
  font: string,
): void {
  if (!pieces.length) return;
  paint(context, (canvas) =>
    inTextSpace(canvas, text, font, (show) => {
      for (const { text: value, x, y } of pieces) show(value, x, y ? -y : 0);
    }),
  );
}
