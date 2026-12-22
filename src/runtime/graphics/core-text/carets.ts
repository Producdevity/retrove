import type { Measure, TextLine } from "./layout";
import { isRightToLeft, pieceStops } from "./pieces";

const HALF = 0.5;
/** A character of a line, by its string index and its edges from the left end of the line. */
interface Caret {
  readonly start: number;
  readonly end: number;
  readonly left: number;
  readonly right: number;
  readonly reversed: boolean;
}
function carets(line: TextLine, measure: Measure): Caret[] {
  let x = 0;
  return line.pieces.flatMap((piece) => {
    const from = x,
      reversed = isRightToLeft(piece);
    x += piece.width;
    return pieceStops(piece, measure)
      .filter((stop) => !stop.newline)
      .map((stop) => ({
        start: piece.start + stop.index,
        end: piece.start + stop.index + stop.length,
        left: from + stop.x,
        right: from + stop.x + stop.width,
        reversed,
      }));
  });
}
/** Where the caret before the character at `index` stands. */
export function offsetForIndex(line: TextLine, index: number, measure: Measure): number {
  const all = carets(line, measure);
  if (index <= line.start) {
    const first = all[0];
    return first?.reversed ? first.right : 0;
  }
  const found = all.find((caret) => index < caret.end);
  if (!found) {
    const last = all.at(-1);
    return last?.reversed ? last.left : line.width;
  }
  return found.reversed ? found.right : found.left;
}
/** The index of the caret nearest to `x`. */
export function indexForPosition(line: TextLine, x: number, measure: Measure): number {
  const all = carets(line, measure).toSorted((first, second) => first.left - second.left);
  const found = all.find((caret) => x < caret.right) ?? all.at(-1);
  if (!found) return line.start;
  const before = x < (found.left + found.right) * HALF;
  return before === found.reversed ? found.end : found.start;
}
