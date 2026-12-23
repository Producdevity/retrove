import type { LinePiece, Measure, TextLine } from "./layout";
import { cutPiece, isSpace, lineOf, pieceStops, splitSpaces } from "./pieces";

export const Truncation = { Start: 0, End: 1, Middle: 2 } as const;
const HALF = 0.5;

/** The pieces from the left edge that fit into `width`, whole characters only. */
function head(line: TextLine, width: number, measure: Measure): LinePiece[] {
  const kept: LinePiece[] = [];
  let left = width;
  for (const piece of line.pieces) {
    if (piece.width <= left) {
      kept.push(piece);
      left -= piece.width;
      continue;
    }
    let to = 0,
      used = 0;
    for (const stop of pieceStops(piece, measure)) {
      if (used + stop.width > left) break;
      used += stop.width;
      to = stop.index + stop.length;
    }
    if (to) kept.push(cutPiece(piece, 0, to, measure));
    break;
  }
  return kept;
}
/** The pieces up to the right edge that fit into `width`. */
function tail(line: TextLine, width: number, measure: Measure): LinePiece[] {
  const kept: LinePiece[] = [];
  let left = width;
  for (const piece of line.pieces.toReversed()) {
    if (piece.width <= left) {
      kept.unshift(piece);
      left -= piece.width;
      continue;
    }
    let from = piece.text.length,
      used = 0;
    for (const stop of pieceStops(piece, measure).toReversed()) {
      if (used + stop.width > left) break;
      used += stop.width;
      from = stop.index;
    }
    if (from < piece.text.length) kept.unshift(cutPiece(piece, from, piece.text.length, measure));
    break;
  }
  return kept;
}

/**
 * The line cut to `width` with `token` where text went missing; undefined when even the token is
 * too wide.
 */
export function truncated(
  line: TextLine,
  width: number,
  kind: number,
  token: TextLine | undefined,
  measure: Measure,
): TextLine | undefined {
  if (line.width <= width) return line;
  const room = width - (token?.width ?? 0);
  if (room < 0) return undefined;
  const front =
      kind === Truncation.Start
        ? []
        : head(line, kind === Truncation.Middle ? room * HALF : room, measure),
    back =
      kind === Truncation.End
        ? []
        : tail(line, kind === Truncation.Middle ? room * HALF : room, measure);
  const cut = front.at(-1)?.end ?? line.start;
  const marks = (token?.pieces ?? []).map((piece) => ({ ...piece, start: cut, end: cut }));
  return lineOf([...front, ...marks, ...back], line, 0, line.pieces[0]?.run.font);
}

/** The line with its spaces widened, by `factor` of what `width` leaves over. */
export function justified(
  line: TextLine,
  factor: number,
  width: number,
  measure: Measure,
): TextLine {
  const pieces = line.pieces.flatMap((piece) => splitSpaces(piece, measure));
  const last = pieces.findLastIndex((piece) => !isSpace(piece));
  const inner = pieces.filter((piece, index) => isSpace(piece) && index < last);
  const count = inner.reduce((sum, piece) => sum + piece.text.length, 0),
    left = (width - (line.width - line.trailing)) * Math.min(1, Math.max(0, factor));
  if (!count || left <= 0) return line;
  const widened = new Set(inner);
  return {
    ...line,
    ...lineOf(
      pieces.map((piece) =>
        widened.has(piece)
          ? { ...piece, width: piece.width + (left * piece.text.length) / count }
          : piece,
      ),
      line,
      line.trailing,
      undefined,
    ),
    ...{ x: line.x, gap: line.gap, above: line.above, below: line.below },
  };
}
