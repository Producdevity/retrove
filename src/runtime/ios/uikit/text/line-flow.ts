import { LineBreak } from "../text-layout";
import type { LayoutOptions, Line, Measure, Piece, Style, StyledRun } from "./layout";
import { cutPiece, lineBox, piecesOf, totalWidth } from "./line-box";
import { nextTabStop, tabShare } from "./tab-stops";
import { truncatePieces, truncates } from "./truncation";

/** Tabs, spaces, ideographs and attachments stand alone; everything else breaks at spaces. */
const TOKEN =
  /\t|[^\S\t\u00a0]+|[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufffc]|(?:(?![\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufffc])[\S\u00a0])+/gu;
const SPACES = /^\s+$/;
const TAB = "\t";
/** Widths come back from the app as floats, which may round below what was measured. */
const TOLERANCE = 0.01;

/** The line that is being filled. */
interface OpenLine {
  readonly start: number;
  readonly x: number;
  readonly top: number;
  readonly before: number;
  readonly room: number;
  readonly inset: number;
  /** The left edge tab stops are measured from. */
  readonly indent: number;
  pieces: Piece[];
  used: number;
  /** A tab that gives way to the text after it. */
  tab: { readonly index: number; readonly share: number; left: number } | undefined;
}

/** Fills lines with the paragraphs of a text, from the top down. */
export class LineFlow {
  readonly #lines: Line[] = [];
  #open: OpenLine | undefined;
  /** Where the next line starts, past the space the last one asks for below itself. */
  #bottom = 0;
  #exhausted = false;
  constructor(
    private readonly text: string,
    private readonly runs: readonly StyledRun[],
    private readonly options: LayoutOptions,
    private readonly measure: Measure,
  ) {}

  get full(): boolean {
    const { maximumLines } = this.options;
    return this.#exhausted || (maximumLines > 0 && this.#lines.length >= maximumLines);
  }
  #styleAt(index: number): Style | undefined {
    const { runs } = this;
    return (runs.find((run) => index >= run.start && index < run.start + run.length) ?? runs.at(-1))
      ?.style;
  }

  /** Lays out `[start, end)`, whose break ends at `next`. */
  paragraph(start: number, end: number, next: number): void {
    const style = this.#styleAt(start);
    if (!style) return;
    const wraps = style.lineBreak === LineBreak.Word || style.lineBreak === LineBreak.Character;
    this.#begin(start, style, true);
    for (const { index, 0: token } of this.text.slice(start, end).matchAll(TOKEN)) {
      if (token === TAB) this.#addTab(start + index, style);
      else this.#addToken(start + index, token, style, wraps);
      if (this.#exhausted || !this.#open) return;
    }
    this.#close(
      next,
      style,
      true,
      !wraps && truncates(style.lineBreak) ? style.lineBreak : undefined,
    );
  }

  #begin(start: number, style: Style, first: boolean): void {
    if (this.full) return;
    const { paragraph } = style,
      { width, fragment } = this.options;
    const before = first && this.#lines.length ? (paragraph?.before ?? 0) : 0,
      y = this.#bottom + before;
    const place = fragment ? fragment(y, lineBox([style]).height, start) : { x: 0, y, width };
    if (!place) {
      this.#exhausted = true;
      return;
    }
    const indent = (first ? paragraph?.firstIndent : paragraph?.headIndent) ?? 0,
      tail = paragraph?.tailIndent ?? 0;
    const room = Math.max(
      0,
      (tail > 0 ? Math.min(tail, place.width) : place.width + tail) - indent,
    );
    this.#open = {
      ...{ start, x: place.x + indent, top: place.y, before, room, indent },
      ...{ inset: width - room, pieces: [], used: 0, tab: undefined },
    };
  }

  #addTab(index: number, style: Style): void {
    const line = this.#open;
    if (!line) return;
    const stop = nextTabStop(style.paragraph, line.indent + line.used),
      width = stop.location - line.indent - line.used;
    const [piece] = piecesOf(this.text, this.runs, index, index + 1, () => width);
    if (!piece) return;
    const share = tabShare(stop);
    line.tab = share ? { index: line.pieces.length, share, left: width } : undefined;
    line.pieces.push(piece);
    line.used += width;
  }
  #place(pieces: readonly Piece[]): void {
    const line = this.#open;
    if (!line) return;
    const width = totalWidth(pieces),
      { tab } = line;
    line.pieces.push(...pieces);
    line.used += width;
    const before = tab && line.pieces[tab.index];
    if (!tab || !before) return;
    const given = Math.min(tab.left, width * tab.share);
    tab.left -= given;
    line.used -= given;
    line.pieces[tab.index] = { ...before, width: before.width - given };
  }
  /** Whether `width` more points go past the right edge. */
  #overflows(width: number): boolean {
    const line = this.#open;
    if (!line) return false;
    const given = line.tab ? Math.min(line.tab.left, width * line.tab.share) : 0;
    return line.used + width - given > line.room + TOLERANCE;
  }
  #addToken(index: number, token: string, style: Style, wraps: boolean): void {
    const pieces = piecesOf(this.text, this.runs, index, index + token.length, this.measure),
      width = totalWidth(pieces);
    // Spaces hang past the edge, so the next line starts with a word.
    if (!wraps || SPACES.test(token) || !this.#overflows(width)) return this.#place(pieces);
    if (style.lineBreak === LineBreak.Word && this.#open?.pieces.length) {
      this.#close(index, style, false);
      this.#begin(index, style, false);
      if (!this.#overflows(width)) return this.#place(pieces);
    }
    this.#breakCharacters(pieces, style);
  }
  #breakCharacters(pieces: readonly Piece[], style: Style): void {
    for (const piece of pieces) {
      let from = 0,
        to = 0;
      const flush = () => {
        if (to > from) this.#place([cutPiece(piece, from, to, this.measure)]);
        from = to;
      };
      for (const character of piece.text) {
        const next = to + character.length;
        const hasText = to > from || Boolean(this.#open?.pieces.length);
        if (hasText && this.#overflows(cutPiece(piece, from, next, this.measure).width)) {
          flush();
          this.#close(piece.start + from, style, false);
          this.#begin(piece.start + from, style, false);
          if (!this.#open) return;
        }
        to = next;
      }
      flush();
    }
  }

  #close(next: number, style: Style, last: boolean, truncation?: number): void {
    const line = this.#open;
    this.#open = undefined;
    if (!line) return;
    while (SPACES.test(line.pieces.at(-1)?.text ?? "x")) line.used -= line.pieces.pop()?.width ?? 0;
    const cut =
      truncation !== undefined && line.used > line.room + TOLERANCE
        ? truncatePieces(line.pieces, line.room, truncation, this.measure)
        : undefined;
    const pieces = cut?.pieces ?? line.pieces;
    const box = lineBox(pieces.length ? pieces.map((piece) => piece.style) : [style]);
    const after = style.lineSpacing + (last ? (style.paragraph?.after ?? 0) : 0);
    this.#lines.push({
      ...{ pieces, ...box, alignment: style.alignment, hidden: cut?.hidden },
      width: cut ? totalWidth(cut.pieces) : line.used,
      ...{ start: line.start, length: next - line.start },
      ...{ top: line.top, before: line.before, after },
      ...{ x: line.x, inset: line.inset },
    });
    this.#bottom = line.top + box.height + after;
  }

  /** The lines, the last one cut when text is left over and the options ask for it. */
  finish(): Line[] {
    const { truncation } = this.options,
      last = this.#lines.at(-1);
    if (!last) return this.#lines;
    const end = last.start + last.length;
    const rest = this.text.slice(end).trim();
    if (rest && truncates(truncation) && truncation !== undefined && !last.hidden) {
      const stop = this.text.slice(last.start).search(/[\n\r\u2028\u2029]/),
        paragraph = stop < 0 ? this.text.length : last.start + stop;
      const pieces = piecesOf(this.text, this.runs, last.start, paragraph, this.measure);
      const cut = truncatePieces(pieces, this.options.width - last.inset, truncation, this.measure);
      if (cut) this.#lines[this.#lines.length - 1] = this.#shortened(last, cut);
    }
    const [final] = this.#lines.splice(-1);
    return final ? [...this.#lines, { ...final, after: 0 }] : [];
  }
  #shortened(line: Line, cut: NonNullable<ReturnType<typeof truncatePieces>>): Line {
    const [from] = cut.hidden;
    const back = cut.pieces.at(-1),
      shown = back && back.length ? back.start : this.text.length;
    return {
      ...line,
      ...cut,
      width: totalWidth(cut.pieces),
      hidden: [from, shown - from],
      length: this.text.length - line.start,
    };
  }
}
