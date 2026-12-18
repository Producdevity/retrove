import type { CtFont } from "../core-text/fonts";

export type TextCanvas = Pick<
  CanvasRenderingContext2D,
  | "font"
  | "fillStyle"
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

/** Draws `value` at the text position and advances the position by its width plus the spacing. */
export function drawText(
  paint: (context: number, draw: (canvas: TextCanvas) => void) => boolean,
  context: number,
  text: TextState,
  value: string,
  font: string,
): void {
  paint(context, (canvas) => {
    canvas.save();
    try {
      canvas.font = font;
      canvas.textAlign = "left";
      canvas.textBaseline = "alphabetic";
      const pieces = text.spacing ? Array.from(value) : [value];
      // Quartz text space is y-up with an identity text matrix; canvas glyphs are y-down.
      canvas.translate(text.x, text.y);
      canvas.transform(...text.matrix, 0, 0);
      canvas.scale(1, -1);
      let advance = 0;
      for (const piece of pieces) {
        if (text.mode === TextMode.Fill || text.mode === TextMode.FillStroke)
          canvas.fillText(piece, advance, 0);
        if (text.mode === TextMode.Stroke || text.mode === TextMode.FillStroke)
          canvas.strokeText(piece, advance, 0);
        advance += canvas.measureText(piece).width + text.spacing;
      }
      text.x += advance;
    } finally {
      canvas.restore();
    }
  });
}
