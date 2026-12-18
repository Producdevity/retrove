const REVERSE_BIT = 8;
const NOT_REQUIRED_BIT = 9;
const CRLF_LENGTH = 2;
export const SubstringEnumeration = {
  Lines: 0,
  Paragraphs: 1,
  ComposedCharacters: 2,
  Words: 3,
  Sentences: 4,
  KindMask: 0xff,
  Reverse: 1 << REVERSE_BIT,
  SubstringNotRequired: 1 << NOT_REQUIRED_BIT,
} as const;
const LINE_SEPARATORS = "\n\r\u0085  ";
const PARAGRAPH_SEPARATORS = "\n\r\u0085 ";
const CARRIAGE_RETURN = "\r";
const LINE_FEED = "\n";

export interface TextRange {
  readonly location: number;
  readonly length: number;
}
export interface LineBounds {
  readonly start: number;
  readonly end: number;
  readonly contentsEnd: number;
}
export interface Substring {
  readonly range: TextRange;
  readonly enclosing: TextRange;
}
export function validRange(value: string, location: number, length: number): void {
  if (location > value.length || length > value.length - location)
    throw new Error(
      `NSRangeException: range {${location}, ${length}} out of bounds; string length ${value.length}`,
    );
}
/** Start, end and end-without-terminator of the lines (or paragraphs) a range touches. */
export function lineBounds(
  value: string,
  location: number,
  length: number,
  separators = LINE_SEPARATORS,
): LineBounds {
  validRange(value, location, length);
  let start = location;
  if (value.charAt(start) === LINE_FEED && value.charAt(start - 1) === CARRIAGE_RETURN) start--;
  while (start > 0 && !separators.includes(value.charAt(start - 1))) start--;
  let at = length > 0 ? location + length - 1 : location;
  while (at < value.length && !separators.includes(value.charAt(at))) at++;
  if (at >= value.length) return { start, end: value.length, contentsEnd: value.length };
  const crlf = value.charAt(at) === CARRIAGE_RETURN && value.charAt(at + 1) === LINE_FEED;
  return { start, end: at + (crlf ? CRLF_LENGTH : 1), contentsEnd: at };
}
export function paragraphBounds(value: string, location: number, length: number): LineBounds {
  return lineBounds(value, location, length, PARAGRAPH_SEPARATORS);
}
function split(value: string, from: number, to: number, separators: string): Substring[] {
  const pieces: Substring[] = [];
  let at = from;
  while (at < to) {
    const bounds = lineBounds(value.slice(0, to), at, 0, separators);
    pieces.push({
      range: { location: at, length: bounds.contentsEnd - at },
      enclosing: { location: at, length: bounds.end - at },
    });
    at = bounds.end;
  }
  return pieces;
}
function segments(
  value: string,
  from: number,
  to: number,
  granularity: "grapheme" | "word" | "sentence",
): Substring[] {
  const pieces: Substring[] = [];
  const text = value.slice(from, to);
  for (const part of new Intl.Segmenter(undefined, { granularity }).segment(text)) {
    if (granularity === "word" && !part.isWordLike) continue;
    const range = { location: from + part.index, length: part.segment.length };
    pieces.push({ range, enclosing: range });
  }
  return pieces;
}
/** The substrings enumerateSubstringsInRange: visits, in the order it visits them. */
export function substringsIn(
  value: string,
  location: number,
  length: number,
  options: number,
): Substring[] {
  validRange(value, location, length);
  const end = location + length;
  const kind = options & SubstringEnumeration.KindMask;
  let pieces: Substring[];
  switch (kind) {
    case SubstringEnumeration.Paragraphs:
      pieces = split(value, location, end, PARAGRAPH_SEPARATORS);
      break;
    case SubstringEnumeration.ComposedCharacters:
      pieces = segments(value, location, end, "grapheme");
      break;
    case SubstringEnumeration.Words:
      pieces = segments(value, location, end, "word");
      break;
    case SubstringEnumeration.Sentences:
      pieces = segments(value, location, end, "sentence");
      break;
    default:
      pieces = split(value, location, end, LINE_SEPARATORS);
  }
  return options & SubstringEnumeration.Reverse ? pieces.reverse() : pieces;
}
/** The composed character sequence around an index; sequences never split surrogate pairs or marks. */
export function composedRange(value: string, location: number, length: number): TextRange {
  validRange(value, location, length);
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value);
  const end = location + length;
  let first = location,
    last = end;
  const head = graphemes.containing(Math.min(location, Math.max(0, value.length - 1)));
  if (head && location < value.length) first = head.index;
  if (length > 0) {
    const tail = graphemes.containing(end - 1);
    if (tail) last = tail.index + tail.segment.length;
  } else if (head && location < value.length) last = head.index + head.segment.length;
  return { location: first, length: last - first };
}
