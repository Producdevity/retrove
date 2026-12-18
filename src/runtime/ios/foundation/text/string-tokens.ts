/** CFStringTokenizerTokenizationUnit. */
export const TokenUnit = {
  Word: 0,
  Sentence: 1,
  Paragraph: 2,
  LineBreak: 3,
  WordBoundary: 4,
} as const;
/** CFStringTokenizerTokenType bits. */
export const TokenType = {
  None: 0,
  Normal: 1,
  HasSubTokens: 2,
  HasDerivedSubTokens: 4,
  HasNumbers: 8,
  HasNonLetters: 16,
  IsCJWord: 32,
} as const;
export interface Token {
  readonly start: number;
  readonly length: number;
  readonly type: number;
}

const NUMBER = /\p{N}/u;
const NON_LETTER = /[^\p{L}\p{M}]/u;
const CJ = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const PARAGRAPH = /[^\n\r\u2028\u2029]*(?:\r\n|[\n\r\u2028\u2029]|$)/gu;
const LINE_BREAK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]\s*|[^\s-]+-*\s*|-+\s*|\s+/gu;
const WORD_FALLBACK = /[\p{L}\p{N}\p{M}]+(?:['\u2019._-][\p{L}\p{N}\p{M}]+)*/gu;
const BOUNDARY_FALLBACK = /[\p{L}\p{N}\p{M}]+(?:['\u2019._-][\p{L}\p{N}\p{M}]+)*|\s+|\S/gu;
const SENTENCE_FALLBACK =
  /[^.!?\u3002\uff01\uff1f]+[.!?\u3002\uff01\uff1f]*\s*|[.!?\u3002\uff01\uff1f]+\s*/gu;

function classify(text: string): number {
  return (
    TokenType.Normal |
    (NUMBER.test(text) ? TokenType.HasNumbers : 0) |
    (NON_LETTER.test(text) ? TokenType.HasNonLetters : 0) |
    (CJ.test(text) ? TokenType.IsCJWord : 0)
  );
}

function matches(text: string, pattern: RegExp): { start: number; length: number }[] {
  return [...text.matchAll(pattern)]
    .filter((match) => match[0].length > 0)
    .map((match) => ({ start: match.index, length: match[0].length }));
}

function segments(text: string, unit: number, tag: string): { start: number; length: number }[] {
  if (unit === TokenUnit.Paragraph) return matches(text, PARAGRAPH);
  if (unit === TokenUnit.LineBreak) return matches(text, LINE_BREAK);
  const granularity = unit === TokenUnit.Sentence ? "sentence" : "word";
  if (!("Segmenter" in Intl)) {
    if (unit === TokenUnit.Sentence) return matches(text, SENTENCE_FALLBACK);
    return matches(text, unit === TokenUnit.Word ? WORD_FALLBACK : BOUNDARY_FALLBACK);
  }
  const wordsOnly = unit === TokenUnit.Word;
  return [...new Intl.Segmenter(tag, { granularity }).segment(text)]
    .filter((part) => !wordsOnly || part.isWordLike)
    .map((part) => ({ start: part.index, length: part.segment.length }));
}

/** The tokens of `text[start, start + length)` in order, with offsets into `text`. */
export function tokenize(
  text: string,
  start: number,
  length: number,
  unit: number,
  tag: string,
): Token[] {
  const slice = text.slice(start, start + length);
  return segments(slice, unit, tag).map((part) => ({
    start: start + part.start,
    length: part.length,
    type: classify(slice.slice(part.start, part.start + part.length)),
  }));
}
