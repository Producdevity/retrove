import { DEFAULT_STYLE } from "../uikit/text/styling";
import {
  layoutAttributed,
  type Line,
  type Measure,
  type Piece,
  type StyledRun,
} from "../uikit/text/layout";
import { lineLeft } from "../uikit/text/drawing";
import { cutPiece } from "../uikit/text/line-box";
import { side } from "./containers";
import { RoomFinder, type AskRoom, type LaidContainer } from "./rooms";
import { NOT_FOUND, type Box, type GuestRange } from "./host";

/** A line of a container: its line fragment, and where its glyphs stand in it. */
export interface PlacedLine {
  readonly line: Line;
  readonly container: number;
  /** The whole height and width the line takes, and the part its text fills. */
  readonly rect: Box;
  readonly used: Box;
  /** The left edge of the first glyph and the baseline, from the corner of the container. */
  readonly left: number;
  readonly baseline: number;
}

const TRAILING_BREAK = /[\n\r\u2028\u2029]$/;

function rest(runs: readonly StyledRun[], from: number, continued: boolean): StyledRun[] {
  return runs.flatMap((run) => {
    const start = Math.max(0, run.start - from),
      end = run.start + run.length - from;
    if (end <= start) return [];
    const { paragraph } = run.style;
    // The rest of a paragraph goes on with its usual indent.
    const style =
      continued && paragraph && !start
        ? { ...run.style, paragraph: { ...paragraph, firstIndent: paragraph.headIndent } }
        : run.style;
    return [{ start, length: end - start, style }];
  });
}

/** A text laid out in a row of containers. A glyph is a UTF-16 unit, numbered like it. */
export class TextLayout {
  readonly lines: PlacedLine[] = [];
  /** The first character that found no room. */
  readonly end: number;
  constructor(
    readonly text: string,
    readonly runs: readonly StyledRun[],
    containers: readonly LaidContainer[],
    private readonly measure: Measure,
    ask: AskRoom,
  ) {
    let from = 0;
    for (const container of containers) {
      if (from >= text.length && this.lines.length) break;
      from = this.#fill(container, from, ask);
    }
    this.end = from;
  }
  #fill(container: LaidContainer, from: number, ask: AskRoom): number {
    const { text } = this,
      { pointer, state } = container,
      { padding } = state;
    const continued = from > 0 && !TRAILING_BREAK.test(text.slice(0, from));
    const runs = text
      ? rest(this.runs, from, continued)
      : [{ start: 0, length: 0, style: DEFAULT_STYLE }];
    const width = Math.max(0, side(state.size[0]) - padding - padding),
      rooms = new RoomFinder(container, ask);
    const lines = layoutAttributed(
      text.slice(from),
      runs,
      {
        ...{ width, maximumLines: state.lines, truncation: state.mode },
        fragment: (y, height, start) => rooms.next(y, height, from + start),
      },
      this.measure,
    );
    lines.forEach((line, index) => {
      const fragment = rooms.given[index];
      if (fragment) this.lines.push(this.#place(line, from, pointer, fragment, width, padding));
    });
    const last = lines.at(-1);
    return last ? from + last.start + last.length : from;
  }
  #place(
    line: Line,
    from: number,
    container: number,
    [x, , fragmentWidth]: Box,
    width: number,
    padding: number,
  ): PlacedLine {
    const left = padding + lineLeft(line, width),
      top = line.top - line.before,
      height = line.before + line.height + line.after;
    const moved: Line = {
      ...line,
      start: line.start + from,
      pieces: line.pieces.map((piece) => ({ ...piece, start: piece.start + from })),
      hidden: line.hidden && [line.hidden[0] + from, line.hidden[1]],
    };
    return {
      ...{ line: moved, container, left, baseline: line.top + line.baseline },
      rect: [x, top, fragmentWidth, height],
      used: [left - padding, top, line.width + padding + padding, height],
    };
  }

  get length(): number {
    return this.text.length;
  }
  isExtra({ line }: PlacedLine): boolean {
    return line.length === 0;
  }
  /** The line after a final paragraph break, or of a text without characters. */
  get extra(): PlacedLine | undefined {
    const last = this.lines.at(-1);
    return last && this.isExtra(last) ? last : undefined;
  }
  lineAt(glyph: number): PlacedLine | undefined {
    return this.lines.find(({ line }) => glyph >= line.start && glyph < line.start + line.length);
  }
  linesIn(container: number): PlacedLine[] {
    return this.lines.filter((line) => line.container === container);
  }
  /** The lines that hold some of the glyphs, with the part each one holds. */
  *linesOver([start, length]: GuestRange): Generator<readonly [PlacedLine, GuestRange]> {
    for (const placed of this.lines) {
      const { line } = placed,
        from = Math.max(start, line.start),
        to = Math.min(start + length, line.start + line.length);
      if (from < to) yield [placed, [from, to - from]];
    }
  }
  rangeOf(lines: readonly PlacedLine[]): GuestRange {
    const [first] = lines,
      last = lines.at(-1);
    return first && last
      ? [first.line.start, last.line.start + last.line.length - first.line.start]
      : [0, 0];
  }
  /** The left edge of a glyph from the corner of its container; of the next one at the end. */
  edge({ line, left }: PlacedLine, glyph: number): number {
    let x = left;
    const hidden = line.hidden;
    for (const piece of line.pieces) {
      if (!piece.length) {
        // Glyphs an ellipsis stands for are where it is.
        if (hidden && glyph >= hidden[0] && glyph < hidden[0] + hidden[1]) return x;
      } else if (glyph < piece.start + piece.length)
        return glyph <= piece.start
          ? x
          : x +
              (piece.text === "\t"
                ? piece.width
                : this.measure(piece.text.slice(0, glyph - piece.start), piece.style));
      x += piece.width;
    }
    return x;
  }
  /** The pieces between two glyphs, cut to them, with their left edges. */
  piecesIn(placed: PlacedLine, from: number, to: number): Array<{ piece: Piece; x: number }> {
    let left = placed.left;
    return placed.line.pieces.flatMap((piece) => {
      const x = left,
        start = Math.max(0, from - piece.start),
        end = Math.min(piece.length, to - piece.start);
      left += piece.width;
      if (!piece.length) return piece.start >= from && piece.start < to ? [{ piece, x }] : [];
      if (start >= end) return [];
      const shown = cutPiece(piece, start, end, this.measure);
      return [{ piece: shown, x: start ? this.edge(placed, piece.start + start) : x }];
    });
  }
  /** The glyph at a point of a container, or nearest to it, and how far through it the point is. */
  hit(container: number, x: number, y: number): { glyph: number; fraction: number } {
    const lines = this.linesIn(container).filter((line) => !this.isExtra(line));
    const placed =
      lines.find(({ rect }) => y < rect[1] + rect[RECT_HEIGHT] && x < rect[0] + rect[RECT_WIDTH]) ??
      lines.at(-1);
    if (!placed) return { glyph: 0, fraction: 0 };
    const { line } = placed,
      end = line.start + line.length;
    let glyph = line.start;
    for (const character of this.text.slice(line.start, end)) {
      const from = this.edge(placed, glyph),
        to = this.edge(placed, glyph + character.length);
      const last = glyph + character.length >= end;
      if (x < to || last || this.edge(placed, end) <= to)
        return {
          glyph,
          fraction: to > from ? Math.min(1, Math.max(0, (x - from) / (to - from))) : 0,
        };
      glyph += character.length;
    }
    return { glyph: line.start, fraction: 0 };
  }
  /** The box around some glyphs: as high as their line fragments. */
  bounds(range: GuestRange, container: number): Box[] {
    const boxes: Box[] = [];
    for (const [placed, [start, length]] of this.linesOver(range)) {
      if (placed.container !== container) continue;
      const from = this.edge(placed, start),
        [, top, , height] = placed.rect;
      boxes.push([from, top, Math.max(0, this.edge(placed, start + length) - from), height]);
    }
    return boxes;
  }
  truncated(glyph: number): GuestRange {
    return this.lineAt(glyph)?.line.hidden ?? [NOT_FOUND, 0];
  }
  styleAt(glyph: number) {
    return (
      this.runs.find((run) => glyph >= run.start && glyph < run.start + run.length)?.style ??
      DEFAULT_STYLE
    );
  }
}
const RECT_WIDTH = 2;
const RECT_HEIGHT = 3;
/** The smallest box around `boxes`. */
export function union(boxes: readonly Box[]): Box {
  if (!boxes.length) return [0, 0, 0, 0];
  const left = Math.min(...boxes.map(([x]) => x)),
    top = Math.min(...boxes.map(([, y]) => y)),
    right = Math.max(...boxes.map(([x, , width]) => x + width)),
    bottom = Math.max(...boxes.map(([, y, , height]) => y + height));
  return [left, top, right - left, bottom - top];
}
