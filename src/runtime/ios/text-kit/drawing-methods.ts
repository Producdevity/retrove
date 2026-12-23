import type { RasterContext } from "../../graphics/core-graphics/bitmap-context";
import { floatBits, floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import {
  drawPieceBackground,
  drawPieceText,
  RULE_WIDTH,
  STRIKE_OFFSET,
  UNDERLINE_OFFSET,
} from "../uikit/text/drawing";
import type { Piece } from "../uikit/text/layout";
import { cssColor } from "../uikit/text/styling";
import { clipRange } from "./glyph-methods";
import { boxFrom, Class, type GuestRange } from "./host";
import type { Managers } from "./managers";
import type { PlacedLine, TextLayout } from "./text-layout";

const Rule = { Start: 0, Length: 1, Style: 2, Offset: 3, OriginX: 10, OriginY: 11 } as const;
const Underlined = { Start: 0, Style: 2, Line: 3 } as const;
/** The words of a line fragment, its glyph range and the container origin. */
const LINE_WORDS = 8;
const Fill = { Boxes: 0, Count: 1, Color: 4 } as const;
const THICK = 2;
const BOX_WORDS = 4;

type DrawPiece = (
  context: RasterContext,
  piece: Piece,
  placed: PlacedLine,
  left: number,
  top: number,
) => void;

/** Drawing from a layout into the current graphics context. */
export function installDrawingMethods(managers: Managers): void {
  const { host } = managers;
  const pieces = (layout: TextLayout, range: GuestRange, draw: DrawPiece, x: number, y: number) =>
    host.draw((context) => {
      context.save();
      context.textBaseline = "alphabetic";
      context.textAlign = "left";
      for (const [placed, [start, length]] of layout.linesOver(range))
        for (const piece of layout.piecesIn(placed, start, start + length))
          draw(context, piece.piece, placed, x + piece.x, y);
      context.restore();
    });
  const drawing = (selector: string, draw: DrawPiece) =>
    managers.query(selector, (layout, args) => {
      const range = clipRange(layout, args(Argument.First), args(Argument.Second));
      pieces(
        layout,
        range,
        draw,
        floatFromBits(args(Argument.Third)),
        floatFromBits(args(Argument.Fourth)),
      );
    });
  drawing("drawGlyphsForGlyphRange:atPoint:", (context, piece, { baseline }, left, y) =>
    drawPieceText(context, piece, left, y + baseline),
  );
  drawing("drawBackgroundForGlyphRange:atPoint:", (context, piece, { line }, left, y) =>
    drawPieceBackground(context, piece, line, left, y + line.top),
  );
  installRules(managers);
  host.method(
    Class.Manager,
    "fillBackgroundRectArray:count:forCharacterRange:color:",
    (_self, args) => {
      const color = cssColor(host, args(Fill.Color));
      host.draw((context) => {
        context.save();
        context.fillStyle = color;
        for (let index = 0; index < args(Fill.Count); index++) {
          const at = args(Fill.Boxes) + index * BOX_WORDS * Uint32Array.BYTES_PER_ELEMENT;
          const box = boxFrom((word) => host.read(at + word * Uint32Array.BYTES_PER_ELEMENT), 0);
          context.fillRect(...box);
        }
        context.restore();
      });
    },
  );
}

/** Underlines and lines through text; the plain versions find the offset for the drawing ones. */
function installRules(managers: Managers): void {
  const { host } = managers;
  for (const [begin, draw, share] of [
    [
      "underlineGlyphRange:underlineType:lineFragmentRect:lineFragmentGlyphRange:containerOrigin:",
      "drawUnderlineForGlyphRange:underlineType:baselineOffset:lineFragmentRect:lineFragmentGlyphRange:containerOrigin:",
      UNDERLINE_OFFSET,
    ],
    [
      "strikethroughGlyphRange:strikethroughType:lineFragmentRect:lineFragmentGlyphRange:containerOrigin:",
      "drawStrikethroughForGlyphRange:strikethroughType:baselineOffset:lineFragmentRect:lineFragmentGlyphRange:containerOrigin:",
      -STRIKE_OFFSET,
    ],
  ] as const) {
    managers.query(begin, async (layout, args, self) => {
      const words = Array.from({ length: LINE_WORDS }, (_, index) => args(Underlined.Line + index)),
        offset = layout.styleAt(args(Underlined.Start)).font.size * share;
      await host.service.send(self, draw, [
        ...[args(Argument.First), args(Argument.Second), args(Underlined.Style)],
        ...[floatBits(offset), ...words],
      ]);
    });
    managers.query(draw, (layout, args) => {
      const style = args(Rule.Style),
        range = clipRange(layout, args(Rule.Start), args(Rule.Length)),
        offset = floatFromBits(args(Rule.Offset));
      if (!style) return;
      host.draw((context) => {
        context.save();
        for (const [placed, [start, length]] of layout.linesOver(range)) {
          const { font, color } = layout.styleAt(start),
            left = layout.edge(placed, start);
          context.fillStyle = color;
          context.fillRect(
            floatFromBits(args(Rule.OriginX)) + left,
            floatFromBits(args(Rule.OriginY)) + placed.baseline + offset,
            layout.edge(placed, start + length) - left,
            Math.max(1, RULE_WIDTH * font.size) * (style & THICK ? THICK : 1),
          );
        }
        context.restore();
      });
    });
  }
}
