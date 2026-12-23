import type { CtFont } from "./fonts";
import {
  Alignment,
  BreakMode,
  lineGapBetween,
  lineSpan,
  Specifier,
  styledAbove,
  styleValue,
  type ParagraphStyle,
} from "./paragraph";
import { lineOf, visibleText } from "./pieces";
import { justified, truncated, Truncation } from "./reshape";
import type { Shared } from "./shared";

export type Rgba = readonly [number, number, number, number];
export interface TextRun {
  readonly start: number;
  readonly length: number;
  readonly font: CtFont;
  readonly color: Rgba | undefined;
  readonly style?: ParagraphStyle | undefined;
  /** The run's attribute dictionary. */
  readonly attributes?: number;
}
export interface AttributedInput {
  readonly text: string;
  /** Runs cover the whole text in order. */
  readonly runs: readonly TextRun[];
  /** Keeps the attribute dictionaries of the runs alive. */
  readonly hold?: Shared;
}
export interface LinePiece {
  readonly start: number;
  readonly end: number;
  readonly run: TextRun;
  /** The characters of the piece, paragraph breaks included. */
  readonly text: string;
  readonly width: number;
}
export interface TextLine {
  readonly start: number;
  /** Includes the paragraph break that ends the line. */
  readonly length: number;
  readonly pieces: readonly LinePiece[];
  /** Typographic width, trailing whitespace included. */
  readonly width: number;
  readonly trailing: number;
  readonly ascent: number;
  readonly descent: number;
  readonly leading: number;
  /** Points a frame reserves above and below the baseline. */
  readonly above: number;
  readonly below: number;
  /** Where a frame starts the line, and the space it leaves above it. */
  readonly x: number;
  readonly gap: number;
}
export type Measure = (font: CtFont, text: string) => number;

const BREAKS = /\r\n|[\n\r\u2028\u2029]/g;
const SPACE = /^[ \t]$/;
const ELLIPSIS = "\u2026";
const TRUNCATIONS: ReadonlyMap<number, number> = new Map([
  [BreakMode.TruncatingHead, Truncation.Start],
  [BreakMode.TruncatingTail, Truncation.End],
  [BreakMode.TruncatingMiddle, Truncation.Middle],
]);
const HALF = 0.5;

function runAt(runs: readonly TextRun[], index: number): TextRun | undefined {
  return runs.find((run) => index >= run.start && index < run.start + run.length) ?? runs.at(-1);
}

interface Token {
  readonly start: number;
  readonly end: number;
  readonly run: TextRun;
  readonly space: boolean;
}
function tokens(input: AttributedInput, start: number, end: number): Token[] {
  const result: Token[] = [];
  for (let index = start; index < end; index++) {
    const run = runAt(input.runs, index);
    if (!run) break;
    const space = SPACE.test(input.text.charAt(index)),
      last = result.at(-1);
    if (last && last.run === run && last.space === space)
      result[result.length - 1] = { ...last, end: index + 1 };
    else result.push({ start: index, end: index + 1, run, space });
  }
  return result;
}

class LineBuilder {
  pieces: LinePiece[] = [];
  width = 0;
  trailing = 0;
  hasWord = false;
  constructor(private readonly start: number) {}
  add(piece: LinePiece, space: boolean): void {
    const last = this.pieces.at(-1);
    if (last && last.run === piece.run && last.end === piece.start)
      this.pieces[this.pieces.length - 1] = {
        ...last,
        end: piece.end,
        text: last.text + piece.text,
        width: last.width + piece.width,
      };
    else this.pieces.push(piece);
    this.width += piece.width;
    this.trailing = space ? this.trailing + piece.width : 0;
    this.hasWord ||= !space;
  }
  finish(end: number, fallback: CtFont | undefined): TextLine {
    const range = { start: this.start, length: end - this.start };
    return lineOf(this.pieces, range, this.trailing, fallback);
  }
}

/** One line holding all of the text, as CTLineCreateWithAttributedString makes. */
export function layoutSingleLine(
  input: AttributedInput,
  measure: Measure,
  start = 0,
  end = input.text.length,
): TextLine {
  const line = new LineBuilder(start);
  for (const token of tokens(input, start, end))
    line.add(piece(input, token, measure), token.space);
  return line.finish(end, runAt(input.runs, start)?.font);
}
function piece(
  input: AttributedInput,
  token: Pick<Token, "start" | "end" | "run">,
  measure: Measure,
): LinePiece {
  const text = input.text.slice(token.start, token.end);
  return { ...token, text, width: measure(token.run.font, visibleText(text)) };
}

/** Greedy wrapping at spaces; words wider than the line break between characters. */
export function layoutLines(input: AttributedInput, width: number, measure: Measure): TextLine[] {
  const lines: TextLine[] = [];
  let start = 0,
    spacing = 0;
  const paragraph = (end: number, next: number) => {
    const style = runAt(input.runs, start)?.style;
    lines.push(...styledParagraph(input, { start, end, next, spacing }, width, measure));
    spacing = styleValue(style, Specifier.ParagraphSpacing);
    start = next;
  };
  for (const match of input.text.matchAll(BREAKS))
    paragraph(match.index, match.index + match[0].length);
  if (start < input.text.length) paragraph(input.text.length, input.text.length);
  return lines;
}

interface Paragraph {
  readonly start: number;
  /** Where the text ends, and where the next paragraph starts. */
  readonly end: number;
  readonly next: number;
  /** The space the previous paragraph asks for after itself. */
  readonly spacing: number;
}
/** The lines of a paragraph, placed and spaced as its style asks. */
function styledParagraph(
  input: AttributedInput,
  paragraph: Paragraph,
  width: number,
  measure: Measure,
): TextLine[] {
  const run = runAt(input.runs, paragraph.start),
    style = run?.style,
    mode = styleValue(style, Specifier.LineBreakMode),
    between = lineGapBetween(style);
  const single = mode === BreakMode.Clipping || TRUNCATIONS.has(mode);
  const lines = single
    ? [singleLine(input, paragraph, lineSpan(style, width, true).width, measure)]
    : wrapParagraph(input, paragraph, width, measure);
  return lines.map((line, index): TextLine => {
    const span = lineSpan(style, width, index === 0),
      alignment = styleValue(style, Specifier.Alignment);
    const full =
      alignment === Alignment.Justified && index < lines.length - 1
        ? justified(line, 1, span.width, measure)
        : line;
    const free = Math.max(0, span.width - (full.width - full.trailing));
    const shift =
      alignment === Alignment.Right ? free : alignment === Alignment.Center ? free * HALF : 0;
    const before = paragraph.spacing + styleValue(style, Specifier.ParagraphSpacingBefore);
    return {
      ...full,
      x: span.x + shift,
      gap: between + (index === 0 ? before : 0),
      above: styledAbove(style, full.above, full.below),
    };
  });
}
/** A paragraph that never wraps, cut short with an ellipsis where its break mode asks for one. */
function singleLine(
  input: AttributedInput,
  { start, end, next }: Paragraph,
  width: number,
  measure: Measure,
): TextLine {
  const line = layoutSingleLine(input, measure, start, end),
    run = runAt(input.runs, start),
    kind = TRUNCATIONS.get(styleValue(run?.style, Specifier.LineBreakMode));
  const token = run && {
    text: ELLIPSIS,
    runs: [{ ...run, start: 0, length: ELLIPSIS.length }],
  };
  const cut =
    kind === undefined || !token
      ? line
      : (truncated(line, width, kind, layoutSingleLine(token, measure), measure) ?? line);
  return { ...cut, length: next - start };
}

function wrapParagraph(
  input: AttributedInput,
  { start, end, next }: Paragraph,
  width: number,
  measure: Measure,
): TextLine[] {
  const run = runAt(input.runs, start),
    style = run?.style,
    byCharacter = styleValue(style, Specifier.LineBreakMode) === BreakMode.CharWrapping;
  const lines: TextLine[] = [];
  let line = new LineBuilder(start),
    room = lineSpan(style, width, true).width;
  const flush = (to: number) => {
    lines.push(line.finish(to, run?.font));
    line = new LineBuilder(to);
    room = lineSpan(style, width, false).width;
  };
  for (const token of tokens(input, start, end)) {
    const whole = piece(input, token, measure);
    if (token.space) {
      line.add(whole, true);
      continue;
    }
    if (!byCharacter && line.hasWord && line.width + whole.width > room) flush(token.start);
    if (line.width + whole.width <= room || (!byCharacter && whole.width <= room)) {
      line.add(whole, false);
      continue;
    }
    let from = token.start;
    for (const char of input.text.slice(token.start, token.end)) {
      const part = piece(input, { ...token, start: from, end: from + char.length }, measure);
      if (line.pieces.length && line.width + part.width > room) flush(from);
      line.add(part, false);
      from += char.length;
    }
  }
  lines.push(line.finish(next, run?.font));
  return lines;
}

/** How many characters from `start` make a line of `width`, the paragraph break included. */
export function suggestBreak(
  input: AttributedInput,
  start: number,
  width: number,
  byCharacter: boolean,
  measure: Measure,
): number {
  if (start >= input.text.length) return 0;
  const style = byCharacter
    ? new Map([[Specifier.LineBreakMode, BreakMode.CharWrapping]])
    : undefined;
  const plain = { text: input.text, runs: input.runs.map((run) => ({ ...run, style })) };
  BREAKS.lastIndex = start;
  const match = BREAKS.exec(input.text);
  BREAKS.lastIndex = 0;
  const end = match?.index ?? input.text.length,
    next = match ? end + match[0].length : end;
  return wrapParagraph(plain, { start, end, next, spacing: 0 }, width, measure)[0]?.length ?? 0;
}
