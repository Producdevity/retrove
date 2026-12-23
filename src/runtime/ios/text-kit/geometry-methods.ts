import { floatBits, floatFromBits, WORD_BYTES } from "../abi/scalars";
import { Argument } from "../objc/host";
import { clipRange } from "./glyph-methods";
import { boxFrom, EMPTY_BOX, NOT_FOUND, type Box, type GuestRange } from "./host";
import type { Managers } from "./managers";
import { union, type PlacedLine, type TextLayout } from "./text-layout";

const BOOL_MASK = 0xff;
/** After a rectangle comes the container. */
const RECT_WORDS = 4;
const Hit = { X: 0, Y: 1, Container: 2, Fraction: 3 } as const;
const Enclosing = { Start: 0, Length: 1, Container: 4, Block: 5 } as const;
const Caret = { Index: 0, Alternate: 1, Display: 2, Positions: 3, Characters: 4 } as const;

/** The line fragments of a layout and where its glyphs stand in them. */
export function installGeometryMethods(managers: Managers): void {
  installLines(managers);
  installPoints(managers);
  installEnumeration(managers);
}
function installLines(managers: Managers): void {
  const { host } = managers;
  const lineBox =
    (box: (line: PlacedLine) => Box) => (layout: TextLayout, args: (index: number) => number) => {
      const placed = layout.lineAt(args(Argument.First));
      host.storeRange(
        args(Argument.Second),
        placed ? [placed.line.start, placed.line.length] : [0, 0],
      );
      return placed ? box(placed) : EMPTY_BOX;
    };
  managers.queryBox(
    "lineFragmentRectForGlyphAtIndex:effectiveRange:",
    lineBox(({ rect }) => rect),
  );
  managers.queryBox(
    "lineFragmentUsedRectForGlyphAtIndex:effectiveRange:",
    lineBox(({ used }) => used),
  );
  managers.queryBox("locationForGlyphAtIndex:", (layout, args) => {
    const placed = layout.lineAt(args(Argument.First));
    if (!placed) return [0, 0];
    const [x, y] = placed.rect;
    return [layout.edge(placed, args(Argument.First)) - x, placed.baseline - y];
  });
  managers.query("textContainerForGlyphAtIndex:effectiveRange:", (layout, args) => {
    const container = layout.lineAt(args(Argument.First))?.container ?? 0;
    host.storeRange(args(Argument.Second), layout.rangeOf(layout.linesIn(container)));
    return container;
  });
  managers.queryRange("glyphRangeForTextContainer:", (layout, args) =>
    layout.rangeOf(layout.linesIn(args(Argument.First))),
  );
  managers.queryBox("usedRectForTextContainer:", (layout, args) =>
    union(layout.linesIn(args(Argument.First)).map(({ used }) => used)),
  );
  managers.queryBox("extraLineFragmentRect", (layout) => layout.extra?.rect ?? EMPTY_BOX);
  managers.queryBox("extraLineFragmentUsedRect", (layout) => layout.extra?.used ?? EMPTY_BOX);
  managers.query("extraLineFragmentTextContainer", (layout) => layout.extra?.container ?? 0);
  managers.queryBox("attachmentSizeForGlyphAtIndex:", (layout, args) => {
    const { attachment } = layout.styleAt(args(Argument.First));
    return attachment ? [attachment.width, attachment.height] : [-1, -1];
  });
  managers.queryRange("rangeOfNominallySpacedGlyphsContainingIndex:", (layout, args) => {
    const glyph = args(Argument.First);
    const piece = layout
      .lineAt(glyph)
      ?.line.pieces.find((each) => glyph >= each.start && glyph < each.start + each.length);
    return piece ? [piece.start, piece.length] : [glyph, glyph < layout.length ? 1 : 0];
  });
}

function installPoints(managers: Managers): void {
  const { host } = managers;
  const hit = (layout: TextLayout, args: (index: number) => number) =>
    layout.hit(args(Hit.Container), floatFromBits(args(Hit.X)), floatFromBits(args(Hit.Y)));
  const storeFraction = (address: number, fraction: number) => {
    if (address) host.write(address, floatBits(fraction));
  };
  managers.query("glyphIndexForPoint:inTextContainer:", (layout, args) => hit(layout, args).glyph);
  for (const selector of [
    "glyphIndexForPoint:inTextContainer:fractionOfDistanceThroughGlyph:",
    "characterIndexForPoint:inTextContainer:fractionOfDistanceBetweenInsertionPoints:",
  ])
    managers.query(selector, (layout, args) => {
      const { glyph, fraction } = hit(layout, args);
      storeFraction(args(Hit.Fraction), fraction);
      return glyph;
    });
  managers.query("fractionOfDistanceThroughGlyphForPoint:inTextContainer:", (layout, args) =>
    floatBits(hit(layout, args).fraction),
  );
  managers.queryBox("boundingRectForGlyphRange:inTextContainer:", (layout, args) => {
    const [start, length] = clipRange(layout, args(Argument.First), args(Argument.Second)),
      container = args(Argument.Third);
    const boxes = layout.bounds([start, length], container),
      { extra } = layout;
    // An empty range has the height of its line and no width.
    if (!length) {
      const placed = layout.lineAt(start) ?? extra;
      if (!placed || placed.container !== container) return EMPTY_BOX;
      const [, y, , height] = placed.rect;
      return [layout.edge(placed, start), y, 0, height];
    }
    return union(boxes);
  });
  const inBox = (layout: TextLayout, args: (index: number) => number): GuestRange => {
    const [x, y, width, height] = boxFrom(args, 0);
    const lines = layout.linesIn(args(RECT_WORDS)).filter(({ rect }) => {
      const [left, top, lineWidth, lineHeight] = rect;
      return left < x + width && left + lineWidth > x && top < y + height && top + lineHeight > y;
    });
    return layout.rangeOf(lines);
  };
  for (const selector of [
    "glyphRangeForBoundingRect:inTextContainer:",
    "glyphRangeForBoundingRectWithoutAdditionalLayout:inTextContainer:",
  ])
    managers.queryRange(selector, inBox);
  managers.query(
    "getLineFragmentInsertionPointsForCharacterAtIndex:alternatePositions:inDisplayOrder:positions:characterIndexes:",
    (layout, args) => {
      const placed = layout.lineAt(args(Caret.Index)) ?? layout.extra;
      if (!placed) return 0;
      const carets: number[] = [];
      let index = placed.line.start;
      const text = layout.text.slice(index, index + placed.line.length).replace(/[\r\n]+$/, "");
      for (const character of text) {
        carets.push(index);
        index += character.length;
      }
      carets.push(index);
      carets.forEach((caret, at) => {
        const offset = at * WORD_BYTES,
          x = layout.edge(placed, caret) - placed.rect[0];
        if (args(Caret.Positions)) host.write(args(Caret.Positions) + offset, floatBits(x));
        if (args(Caret.Characters)) host.write(args(Caret.Characters) + offset, caret);
      });
      return carets.length;
    },
  );
}

function installEnumeration(managers: Managers): void {
  const { host } = managers,
    { service } = host;
  /** Calls a block whose last argument is `BOOL *stop` until it sets it. */
  const visit = async (block: number, calls: readonly (readonly number[])[]): Promise<void> => {
    await host.withWords(1, async (stop) => {
      for (const words of calls) {
        await service.callBlock(block, [...words, stop]);
        if (host.read(stop) & BOOL_MASK) return;
      }
    });
  };
  managers.query("enumerateLineFragmentsForGlyphRange:usingBlock:", (layout, args) => {
    const range = clipRange(layout, args(Argument.First), args(Argument.Second));
    return visit(
      args(Argument.Third),
      [...layout.linesOver(range)].map(([{ rect, used, container, line }]) => [
        ...[...rect, ...used].map(floatBits),
        ...[container, line.start, line.length],
      ]),
    );
  });
  managers.query(
    "enumerateEnclosingRectsForGlyphRange:withinSelectedGlyphRange:inTextContainer:usingBlock:",
    (layout, args) => {
      const range = clipRange(layout, args(Enclosing.Start), args(Enclosing.Length)),
        selected: GuestRange = [args(Argument.Third), args(Argument.Fourth)],
        container = args(Enclosing.Container);
      const boxes =
        selected[0] >= NOT_FOUND
          ? layout.bounds(range, container)
          : selectionBoxes(layout, range, selected, container);
      return visit(
        args(Enclosing.Block),
        boxes.map((box) => box.map(floatBits)),
      );
    },
  );
}
/** A selection reaches to the right edge of every line it goes on from. */
function selectionBoxes(
  layout: TextLayout,
  range: GuestRange,
  [start, length]: GuestRange,
  container: number,
): Box[] {
  return [...layout.linesOver(range)].flatMap(([placed, [from, count]]): Box[] => {
    if (placed.container !== container) return [];
    const { line, rect } = placed,
      [edge, top, width, height] = rect,
      end = line.start + line.length;
    const left = start < line.start && from === line.start ? edge : layout.edge(placed, from),
      right =
        start + length > end && from + count === end
          ? edge + width
          : layout.edge(placed, from + count);
    return [[left, top, Math.max(0, right - left), height]];
  });
}
