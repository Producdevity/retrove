import { TokenUnit, tokenize } from "../../foundation/text/string-tokens";
import {
  HIGH_SURROGATE_MAX,
  HIGH_SURROGATE_MIN,
  LOW_SURROGATE_MAX,
  LOW_SURROGATE_MIN,
  TextGranularity,
} from "./constants";

export type Span = readonly [start: number, end: number];

const LOCALE = "en";
const PAIR_LENGTH = 2;
const SINGLE_LENGTH = 1;
const LINE_END = /[\r\n\u2028\u2029]+$/u;

const isHigh = (code: number) => code >= HIGH_SURROGATE_MIN && code <= HIGH_SURROGATE_MAX;
const isLow = (code: number) => code >= LOW_SURROGATE_MIN && code <= LOW_SURROGATE_MAX;

/** The offset after the code point that starts at `offset`. */
export function nextCharacter(text: string, offset: number): number {
  const pair = isHigh(text.charCodeAt(offset)) && isLow(text.charCodeAt(offset + SINGLE_LENGTH));
  return Math.min(text.length, offset + (pair ? PAIR_LENGTH : SINGLE_LENGTH));
}

/** The offset where the code point that ends at `offset` starts. */
export function previousCharacter(text: string, offset: number): number {
  const pair =
    isLow(text.charCodeAt(offset - SINGLE_LENGTH)) && isHigh(text.charCodeAt(offset - PAIR_LENGTH));
  return Math.max(0, offset - (pair ? PAIR_LENGTH : SINGLE_LENGTH));
}

/** The spans of the text units of a granularity that is made of whole-text spans. */
export function unitSpans(text: string, granularity: number): readonly Span[] {
  switch (granularity) {
    case TextGranularity.Word:
      return tokenize(text, 0, text.length, TokenUnit.Word, LOCALE).map(
        ({ start, length }): Span => [start, start + length],
      );
    case TextGranularity.Sentence:
      return trimmed(text, TokenUnit.Sentence);
    case TextGranularity.Paragraph:
    case TextGranularity.Line:
      return trimmed(text, TokenUnit.Paragraph);
    case TextGranularity.Document:
      return [[0, text.length]];
    default:
      return [];
  }
}

function trimmed(text: string, unit: number): readonly Span[] {
  return tokenize(text, 0, text.length, unit, LOCALE).map(({ start, length }): Span => {
    const piece = text.slice(start, start + length);
    return [start, start + length - (LINE_END.exec(piece)?.[0].length ?? 0)];
  });
}

/** Whether `position` is where a unit of `granularity` ends (forward) or starts (backward). */
export function atBoundary(
  text: string,
  position: number,
  granularity: number,
  forward: boolean,
): boolean {
  if (granularity === TextGranularity.Character) return true;
  return unitSpans(text, granularity).some(([start, end]) => position === (forward ? end : start));
}

/** Whether the character after (forward) or before (backward) `position` is inside a unit. */
export function withinUnit(
  text: string,
  position: number,
  granularity: number,
  forward: boolean,
): boolean {
  if (granularity === TextGranularity.Character)
    return forward ? position < text.length : position > 0;
  return enclosing(text, position, granularity, forward) !== undefined;
}

/** The next unit boundary in a direction; the document's edge counts as one. */
export function nextBoundary(
  text: string,
  position: number,
  granularity: number,
  forward: boolean,
): number | undefined {
  if (granularity === TextGranularity.Character) {
    if (forward) return position < text.length ? nextCharacter(text, position) : undefined;
    return position > 0 ? previousCharacter(text, position) : undefined;
  }
  const spans = unitSpans(text, granularity);
  const candidates = forward
    ? spans.map(([, end]) => end).filter((end) => end > position)
    : spans.map(([start]) => start).filter((start) => start < position);
  if (candidates.length) return forward ? Math.min(...candidates) : Math.max(...candidates);
  if (forward) return position < text.length ? text.length : undefined;
  return position > 0 ? 0 : undefined;
}

/** The unit that contains `position`; at a boundary the direction picks the side. */
export function enclosing(
  text: string,
  position: number,
  granularity: number,
  forward: boolean,
): Span | undefined {
  if (granularity === TextGranularity.Character) {
    if (forward)
      return position < text.length ? [position, nextCharacter(text, position)] : undefined;
    return position > 0 ? [previousCharacter(text, position), position] : undefined;
  }
  return unitSpans(text, granularity).find(([start, end]) =>
    forward ? start <= position && position < end : start < position && position <= end,
  );
}
