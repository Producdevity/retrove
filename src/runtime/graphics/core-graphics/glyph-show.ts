import { floatFromBits, WORD_BYTES } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Face } from "../core-text/faces";
import { glyphText } from "../fonts/glyphs";
import type { Imports } from "./context-calls";
import { drawPieces, drawText, type TextCanvas, type TextPiece, type TextState } from "./text-draw";

export interface GlyphShowHost {
  readBytes(pointer: number, length: number): Uint8Array;
  paint(context: number, draw: (canvas: TextCanvas) => void): boolean;
}
const AtPoint = { Context: 0, X: 1, Y: 2, Glyphs: 3, Count: 4 } as const;
const Show = { Context: 0, Glyphs: 1, Count: 2 } as const;
const Placed = { Context: 0, Glyphs: 1, Places: 2, Count: 3 } as const;
const GLYPH_BYTES = 2;
const PAIR_BYTES = WORD_BYTES + WORD_BYTES;

/** The CGGlyphs of a guest array. */
export function readGlyphs(
  host: Pick<GlyphShowHost, "readBytes">,
  pointer: number,
  count: number,
): number[] {
  const length = Math.max(0, count | 0);
  const bytes = host.readBytes(pointer, length * GLYPH_BYTES),
    data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length }, (_, index) => data.getUint16(index * GLYPH_BYTES, true));
}
/** The CGPoints or CGSizes of a guest array. */
export function readPairs(
  host: Pick<GlyphShowHost, "readBytes">,
  pointer: number,
  count: number,
): Array<readonly [number, number]> {
  const length = Math.max(0, count | 0);
  const bytes = host.readBytes(pointer, length * PAIR_BYTES),
    data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length }, (_, index) => [
    data.getFloat32(index * PAIR_BYTES, true),
    data.getFloat32(index * PAIR_BYTES + WORD_BYTES, true),
  ]);
}
/** Each glyph as the text that draws it, at its own place. */
export function glyphPieces(
  face: Face,
  glyphs: readonly number[],
  places: ReadonlyArray<readonly [number, number]>,
): TextPiece[] {
  return glyphs.map((glyph, index) => {
    const [x, y] = places[index] ?? [0, 0];
    return { text: glyphText(face.glyphs, [glyph]), x, y };
  });
}

/** Drawing glyphs with the CGFont of a context. */
export function glyphShowImports(
  host: GlyphShowHost,
  state: (context: number) => TextState,
  face: (font: number) => Face | undefined,
): Imports {
  const paint = (context: number, draw: (canvas: TextCanvas) => void) => host.paint(context, draw);
  const show = (context: number, pointer: number, count: number) => {
    const text = state(context),
      font = face(text.font),
      glyphs = readGlyphs(host, pointer, count);
    if (!font || !glyphs.length) return;
    drawText(paint, context, text, glyphText(font.glyphs, glyphs), font.css(text.size));
  };
  return {
    _CGContextShowGlyphs: (a: GuestArguments) =>
      show(a(Show.Context), a(Show.Glyphs), a(Show.Count)),
    _CGContextShowGlyphsAtPoint: (a: GuestArguments) => {
      const text = state(a(AtPoint.Context));
      text.x = floatFromBits(a(AtPoint.X));
      text.y = floatFromBits(a(AtPoint.Y));
      show(a(AtPoint.Context), a(AtPoint.Glyphs), a(AtPoint.Count));
    },
    _CGContextShowGlyphsAtPositions: (a: GuestArguments) => {
      const text = state(a(Placed.Context)),
        font = face(text.font);
      if (!font) return;
      const pieces = glyphPieces(
        font,
        readGlyphs(host, a(Placed.Glyphs), a(Placed.Count)),
        readPairs(host, a(Placed.Places), a(Placed.Count)),
      );
      drawPieces(paint, a(Placed.Context), text, pieces, font.css(text.size));
    },
    _CGContextShowGlyphsWithAdvances: (a: GuestArguments) => {
      const text = state(a(Placed.Context)),
        font = face(text.font);
      if (!font) return;
      const advances = readPairs(host, a(Placed.Places), a(Placed.Count));
      readGlyphs(host, a(Placed.Glyphs), a(Placed.Count)).forEach((glyph, index) => {
        drawPieces(
          paint,
          a(Placed.Context),
          text,
          glyphPieces(font, [glyph], []),
          font.css(text.size),
        );
        const [x, y] = advances[index] ?? [0, 0];
        text.x += x;
        text.y += y;
      });
    },
  };
}
