import type { LinePiece, Measure, TextLine, TextRun } from "./layout";
import type { CtFont } from "./fonts";

const NEWLINES = /[\n\r\u2028\u2029]/g;
const NEWLINE = /^[\n\r\u2028\u2029]$/;
const SPACES = /^[ \t]+$/;
/** Hebrew, Arabic and the other right-to-left scripts of the Basic Multilingual Plane. */
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;

export function visibleText(text: string): string {
  return text.replace(NEWLINES, "");
}
export const isRightToLeft = (piece: Pick<LinePiece, "text">): boolean =>
  RIGHT_TO_LEFT.test(piece.text);

/** One character of a piece and where it stands from the left edge of the piece. */
export interface Stop {
  /** The UTF-16 offset of the character inside the piece, and its length. */
  readonly index: number;
  readonly length: number;
  readonly character: number;
  readonly x: number;
  readonly width: number;
  readonly newline: boolean;
}
const known = new WeakMap<LinePiece, readonly Stop[]>();
/** The characters of a piece in text order; kerning is part of their positions. */
export function pieceStops(piece: LinePiece, measure: Measure): readonly Stop[] {
  const cached = known.get(piece);
  if (cached) return cached;
  const reversed = isRightToLeft(piece),
    stops: Stop[] = [];
  if (piece.tab) {
    const { width, text } = piece;
    stops.push({
      ...{ index: 0, length: 1, x: 0, newline: false, width },
      character: text.codePointAt(0) ?? 0,
    });
    known.set(piece, stops);
    return stops;
  }
  let index = 0,
    seen = "",
    from = 0;
  for (const text of piece.text) {
    const newline = NEWLINE.test(text);
    if (!newline) seen += text;
    const to = newline ? from : measure(piece.run, seen);
    stops.push({
      ...{ index, length: text.length, newline, width: to - from },
      character: text.codePointAt(0) ?? 0,
      x: reversed ? piece.width - to : from,
    });
    index += text.length;
    from = to;
  }
  known.set(piece, stops);
  return stops;
}

/** The heights a run gives its line; a delegate's come instead of the font's. */
export function runMetrics({
  delegate,
  font,
}: Pick<TextRun, "font" | "delegate">): Pick<CtFont, "ascent" | "descent" | "leading" | "lineGap"> {
  return delegate
    ? { ascent: delegate.ascent, descent: delegate.descent, leading: 0, lineGap: 0 }
    : font;
}
/** Points a frame reserves above and below the baseline; they are whole numbers. */
function boxOf(fonts: readonly ReturnType<typeof runMetrics>[]): Pick<TextLine, "above" | "below"> {
  return {
    above: Math.max(0, ...fonts.map((font) => Math.round(font.ascent) + font.lineGap)),
    below: Math.max(0, ...fonts.map((font) => Math.round(font.descent) + Math.round(font.leading))),
  };
}
/** A line made of `pieces`; `fallback` gives an empty line its height. */
export function lineOf(
  pieces: readonly LinePiece[],
  range: Pick<TextLine, "start" | "length">,
  trailing: number,
  fallback: CtFont | undefined,
): TextLine {
  const fonts = pieces.map((piece) => runMetrics(piece.run));
  const used = fonts.length ? fonts : fallback ? [fallback] : [];
  return {
    ...range,
    ...{ pieces, trailing, x: 0, gap: 0 },
    width: pieces.reduce((sum, piece) => sum + piece.width, 0),
    ascent: Math.max(0, ...used.map((font) => font.ascent)),
    descent: Math.max(0, ...used.map((font) => font.descent)),
    leading: Math.max(0, ...used.map((font) => font.leading)),
    ...boxOf(used),
  };
}
/** The part of a piece between two offsets into its text. */
export function cutPiece(piece: LinePiece, from: number, to: number, measure: Measure): LinePiece {
  if (from <= 0 && to >= piece.text.length) return piece;
  const text = piece.text.slice(from, to);
  return {
    ...{ text, run: piece.run, start: piece.start + from, end: piece.start + to },
    width: measure(piece.run, visibleText(text)),
  };
}
/** Alternating pieces of spaces and of everything else. */
export function splitSpaces(piece: LinePiece, measure: Measure): LinePiece[] {
  let at = 0;
  return piece.text
    .split(/([ \t]+)/)
    .filter(Boolean)
    .map((text) => {
      const from = at;
      at += text.length;
      return cutPiece(piece, from, at, measure);
    });
}
export const isSpace = (piece: LinePiece): boolean => !piece.tab && SPACES.test(piece.text);
