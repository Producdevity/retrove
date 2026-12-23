import { LineBreak } from "../text-layout";
import type { Measure, Piece } from "./layout";
import { cutPiece, totalWidth } from "./line-box";

const ELLIPSIS = "…";
const HALF = 0.5;
export const truncates = (mode: number | undefined): boolean =>
  mode === LineBreak.Head || mode === LineBreak.Tail || mode === LineBreak.Middle;

/** The pieces from one end that fit into `width`, whole characters only. */
function fitting(
  pieces: readonly Piece[],
  width: number,
  fromEnd: boolean,
  measure: Measure,
): Piece[] {
  const kept: Piece[] = [];
  let left = width;
  for (const piece of fromEnd ? pieces.toReversed() : pieces) {
    if (piece.width <= left) {
      kept.push(piece);
      left -= piece.width;
      continue;
    }
    let best: Piece | undefined,
      count = 0;
    const characters = Array.from(piece.text);
    for (const character of fromEnd ? characters.toReversed() : characters) {
      count += character.length;
      const part = fromEnd
        ? cutPiece(piece, piece.length - count, piece.length, measure)
        : cutPiece(piece, 0, count, measure);
      if (part.width > left) break;
      best = part;
    }
    if (best) kept.push(best);
    break;
  }
  return fromEnd ? kept.toReversed() : kept;
}

/** Cuts pieces to `width` with an ellipsis where text went missing. */
export function truncatePieces(
  pieces: readonly Piece[],
  width: number,
  mode: number,
  measure: Measure,
): { pieces: Piece[]; hidden: readonly [number, number] } | undefined {
  const [first] = pieces,
    last = pieces.at(-1);
  if (!first || !last) return undefined;
  const room = Math.max(0, width - measure(ELLIPSIS, first.style)),
    share = mode === LineBreak.Middle ? room * HALF : room;
  const front = mode === LineBreak.Head ? [] : fitting(pieces, share, false, measure),
    end = front.at(-1),
    from = end ? end.start + end.length : first.start;
  const back =
    mode === LineBreak.Tail
      ? []
      : fitting(
          pieces,
          mode === LineBreak.Middle ? room - totalWidth(front) : share,
          true,
          measure,
        );
  const to = back[0]?.start ?? last.start + last.length;
  const { style } = end ?? back[0] ?? first;
  const mark = { text: ELLIPSIS, style, start: from, length: 0, width: measure(ELLIPSIS, style) };
  return { pieces: [...front, mark, ...back], hidden: [from, Math.max(0, to - from)] };
}
