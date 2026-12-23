import { doubleBits, doubleFromBits, floatBits, floatFromBits } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "../core-graphics/context-calls";
import type { GlyphBox } from "../core-graphics/font-metrics";
import { storeFloats } from "../core-graphics/struct-store";
import { indexForPosition, offsetForIndex } from "./carets";
import { drawLine } from "./draw";
import { cssFont } from "./fonts";
import { unionBox } from "./font-glyph-imports";
import { storeFloat, storeRange } from "./guest-values";
import type { CoreTextPlatform } from "./host";
import { layoutSingleLine, type LinePiece } from "./layout";
import { pieceStops, visibleText } from "./pieces";
import { justified, truncated } from "./reshape";
import { readInput } from "./source";
import type { CoreTextTables, LineObject } from "./tables";

const Arg = { Line: 0, Ascent: 1, Descent: 2, Leading: 3, Context: 1, Stret: 1 } as const;
const Index = { Line: 0, Index: 1, Secondary: 2, X: 1 } as const;
const Flush = { Line: 0, Factor: 1, Width: 2 } as const;
const Truncate = { Line: 0, Width: 1, Kind: 3, Token: 4 } as const;
const Image = { Destination: 0, Line: 1, Context: 2 } as const;
const NOT_FOUND = -1;

/** The ink of some pieces that start at `x`. */
export function inkBox(
  platform: Pick<CoreTextPlatform, "measurer">,
  pieces: readonly LinePiece[],
  x: number,
): GlyphBox {
  let at = x;
  return unionBox(
    pieces.map((piece): GlyphBox => {
      if (piece.run.delegate) {
        at += piece.width;
        return [at, 0, 0, 0];
      }
      const [left, bottom, width, height] = platform.measurer.ink(
        cssFont(piece.run.font),
        visibleText(piece.text),
      );
      const box: GlyphBox = [at + left, bottom, width, height];
      at += piece.width;
      return box;
    }),
  );
}
/** Moves a box to the text position of a context, which image bounds are relative to. */
export function atTextPosition(
  platform: CoreTextPlatform,
  context: number,
  [x, y, width, height]: GlyphBox,
): GlyphBox {
  const state = context ? platform.textState(context) : { x: 0, y: 0 };
  return width || height ? [x + state.x, y + state.y, width, height] : [0, 0, 0, 0];
}

/** Lines made out of other lines. */
function reshapedLines({ lines, measure, addLine }: CoreTextTables): Imports {
  const width = (a: GuestArguments, first: number) => doubleFromBits(a(first), a(first + 1));
  return {
    _CTLineCreateTruncatedLine: (a: GuestArguments) => {
      const item = lines.get(a(Truncate.Line)),
        token = lines.get(a(Truncate.Token))?.line;
      const cut =
        item && truncated(item.line, width(a, Truncate.Width), a(Truncate.Kind), token, measure);
      return item && cut ? addLine(cut, item.offset, item.hold) : 0;
    },
    _CTLineCreateJustifiedLine: (a: GuestArguments) => {
      const item = lines.get(a(Flush.Line));
      if (!item) return 0;
      const line = justified(
        item.line,
        floatFromBits(a(Flush.Factor)),
        width(a, Flush.Width),
        measure,
      );
      return addLine(line, item.offset, item.hold);
    },
  };
}

/** Where characters stand in a line. */
function lineCarets(platform: CoreTextPlatform, { lines, measure }: CoreTextTables): Imports {
  return {
    _CTLineGetOffsetForStringIndex: (a: GuestArguments) => {
      const item = lines.get(a(Index.Line));
      const offset = item
        ? offsetForIndex(item.line, (a(Index.Index) | 0) - item.offset, measure)
        : 0;
      storeFloat(platform.memory, a(Index.Secondary), offset);
      return floatBits(offset);
    },
    _CTLineGetStringIndexForPosition: (a: GuestArguments) => {
      const item = lines.get(a(Index.Line));
      return item
        ? item.offset + indexForPosition(item.line, floatFromBits(a(Index.X)), measure)
        : NOT_FOUND;
    },
    _CTLineGetPenOffsetForFlush: (a: GuestArguments) => {
      const line = lines.get(a(Flush.Line))?.line;
      if (!line) return doubleBits(0);
      const factor = Math.min(1, Math.max(0, floatFromBits(a(Flush.Factor)))),
        width = doubleFromBits(a(Flush.Width), a(Flush.Width + 1));
      return doubleBits(Math.max(0, width - (line.width - line.trailing)) * factor);
    },
  };
}

/** CTLine over an attributed string. */
export function lineImports(platform: CoreTextPlatform, tables: CoreTextTables): Imports {
  const { lines, runs, measure } = tables,
    { host, memory } = platform;
  /** The CFArray of a line's runs, which the line keeps. */
  const runArray = (item: LineObject): number => {
    if (item.runs) return item.runs;
    let x = 0;
    const handles = item.line.pieces.map((piece) => {
      const handle = runs.add({ piece, x, offset: item.offset, hold: item.hold?.retain() });
      x += piece.width;
      return handle;
    });
    item.runs = host.array(handles);
    for (const handle of handles) void runs.release(handle);
    return item.runs;
  };
  return {
    ...reshapedLines(tables),
    ...lineCarets(platform, tables),
    _CTLineCreateWithAttributedString: async (a: GuestArguments) => {
      const input = a(0) ? await readInput(platform, tables, a(0)) : undefined;
      if (!input) return 0;
      return lines.add({
        line: layoutSingleLine(input, measure),
        ...{ offset: 0, hold: input.hold, runs: 0 },
      });
    },
    _CTLineGetGlyphRuns: (a: GuestArguments) => {
      const item = lines.get(a(Arg.Line));
      return item ? runArray(item) : 0;
    },
    _CTLineGetGlyphCount: (a: GuestArguments) =>
      (lines.get(a(Arg.Line))?.line.pieces ?? []).reduce(
        (sum, piece) => sum + pieceStops(piece, measure).filter((stop) => !stop.newline).length,
        0,
      ),
    _CTLineGetTypographicBounds: (a: GuestArguments) => {
      const line = lines.get(a(Arg.Line))?.line;
      storeFloat(memory, a(Arg.Ascent), line?.ascent ?? 0);
      storeFloat(memory, a(Arg.Descent), line?.descent ?? 0);
      storeFloat(memory, a(Arg.Leading), line?.leading ?? 0);
      return doubleBits(line?.width ?? 0);
    },
    _CTLineGetImageBounds: (a: GuestArguments) => {
      const pieces = lines.get(a(Image.Line))?.line.pieces ?? [];
      const box = atTextPosition(platform, a(Image.Context), inkBox(platform, pieces, 0));
      return storeFloats(memory, a(Image.Destination), box);
    },
    _CTLineGetTrailingWhitespaceWidth: (a: GuestArguments) =>
      doubleBits(lines.get(a(Arg.Line))?.line.trailing ?? 0),
    _CTLineGetStringRange: (a: GuestArguments) => {
      const item = lines.get(a(Arg.Stret));
      return storeRange(
        platform,
        a(0),
        item ? item.offset + item.line.start : 0,
        item?.line.length ?? 0,
      );
    },
    _CTLineDraw: (a: GuestArguments) => {
      const item = lines.get(a(Arg.Line));
      if (!item) return;
      const state = platform.textState(a(Arg.Context));
      platform.paint(a(Arg.Context), (canvas) =>
        drawLine(canvas, item.line.pieces, state, state.x, state.y),
      );
      state.x += item.line.width;
    },
  };
}
