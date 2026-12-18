import type { CtFont } from "./fonts";

export type Rgba = readonly [number, number, number, number];
export interface TextRun {
  readonly start: number;
  readonly length: number;
  readonly font: CtFont;
  readonly color: Rgba | undefined;
}
export interface AttributedInput {
  readonly text: string;
  /** Runs cover the whole text in order. */
  readonly runs: readonly TextRun[];
}
export interface LinePiece {
  readonly start: number;
  readonly end: number;
  readonly run: TextRun;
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
  /** Points a frame reserves above and below the baseline; they are whole numbers. */
  readonly above: number;
  readonly below: number;
}
export type Measure = (font: CtFont, text: string) => number;

const BREAKS = /\r\n|[\n\r\u2028\u2029]/g;
const SPACE = /^[ \t]$/;
const NEWLINES = /[\n\r\u2028\u2029]/g;

export function visibleText(text: string): string {
  return text.replace(NEWLINES, "");
}
function runAt(runs: readonly TextRun[], index: number): TextRun | undefined {
  return runs.find((run) => index >= run.start && index < run.start + run.length) ?? runs.at(-1);
}
function boxOf(fonts: readonly CtFont[]): Pick<TextLine, "above" | "below"> {
  return {
    above: Math.max(0, ...fonts.map((font) => Math.round(font.ascent) + font.lineGap)),
    below: Math.max(0, ...fonts.map((font) => Math.round(font.descent) + Math.round(font.leading))),
  };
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
        width: last.width + piece.width,
      };
    else this.pieces.push(piece);
    this.width += piece.width;
    this.trailing = space ? this.trailing + piece.width : 0;
    this.hasWord ||= !space;
  }
  finish(end: number, fallback: CtFont | undefined): TextLine {
    const fonts = this.pieces.map((piece) => piece.run.font);
    const used = fonts.length ? fonts : fallback ? [fallback] : [];
    return {
      start: this.start,
      length: end - this.start,
      pieces: this.pieces,
      width: this.width,
      trailing: this.trailing,
      ascent: Math.max(0, ...used.map((font) => font.ascent)),
      descent: Math.max(0, ...used.map((font) => font.descent)),
      leading: Math.max(0, ...used.map((font) => font.leading)),
      ...boxOf(used),
    };
  }
}

/** One line holding all of the text, as CTLineCreateWithAttributedString makes. */
export function layoutSingleLine(input: AttributedInput, measure: Measure): TextLine {
  const line = new LineBuilder(0);
  for (const token of tokens(input, 0, input.text.length))
    line.add(piece(input, token, measure), token.space);
  return line.finish(input.text.length, input.runs[0]?.font);
}
function piece(
  input: AttributedInput,
  token: Pick<Token, "start" | "end" | "run">,
  measure: Measure,
): LinePiece {
  const text = visibleText(input.text.slice(token.start, token.end));
  return {
    start: token.start,
    end: token.end,
    run: token.run,
    width: measure(token.run.font, text),
  };
}

/** Greedy wrapping at spaces; words wider than the line break between characters. */
export function layoutLines(input: AttributedInput, width: number, measure: Measure): TextLine[] {
  const lines: TextLine[] = [];
  let start = 0;
  for (const match of input.text.matchAll(BREAKS)) {
    const next = match.index + match[0].length;
    lines.push(...wrapParagraph(input, start, match.index, next, width, measure));
    start = next;
  }
  if (start < input.text.length)
    lines.push(
      ...wrapParagraph(input, start, input.text.length, input.text.length, width, measure),
    );
  return lines;
}

function wrapParagraph(
  input: AttributedInput,
  start: number,
  end: number,
  next: number,
  width: number,
  measure: Measure,
): TextLine[] {
  const lines: TextLine[] = [];
  let line = new LineBuilder(start);
  const flush = (to: number) => {
    lines.push(line.finish(to, runAt(input.runs, start)?.font));
    line = new LineBuilder(to);
  };
  for (const token of tokens(input, start, end)) {
    const whole = piece(input, token, measure);
    if (token.space) {
      line.add(whole, true);
      continue;
    }
    if (line.hasWord && line.width + whole.width > width) flush(token.start);
    if (whole.width <= width) {
      line.add(whole, false);
      continue;
    }
    let from = token.start;
    for (const char of Array.from(input.text.slice(token.start, token.end))) {
      const part = piece(input, { ...token, start: from, end: from + char.length }, measure);
      if (line.pieces.length && line.width + part.width > width) flush(from);
      line.add(part, false);
      from += char.length;
    }
  }
  lines.push(line.finish(next, runAt(input.runs, start)?.font));
  return lines;
}
