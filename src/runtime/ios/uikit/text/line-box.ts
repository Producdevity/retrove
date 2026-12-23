import { fontAscender, fontDescender } from "../font-metrics";
import { fontLineHeight } from "../fonts";
import type { Line, Measure, Piece, Style, StyledRun } from "./layout";

const HALF = 2;
/** The heights above and below the baseline that a style needs. */
function reach(style: Style): readonly [number, number] {
  const { attachment, font, paragraph } = style;
  if (attachment)
    return [Math.max(0, attachment.y + attachment.height), Math.max(0, -attachment.y)];
  const natural = fontLineHeight(font) * (paragraph?.heightMultiple || 1),
    ascender = fontAscender(font),
    content = ascender - fontDescender(font);
  const height = Math.min(
    style.maximumLineHeight > 0 ? style.maximumLineHeight : Infinity,
    Math.max(style.minimumLineHeight, natural),
  );
  const above = (height - content) / HALF + ascender;
  return [above, height - above];
}
export function lineBox(styles: readonly Style[]): Pick<Line, "height" | "baseline"> {
  const reaches = styles.map(reach);
  const baseline = Math.max(...reaches.map(([above]) => above));
  return { baseline, height: baseline + Math.max(...reaches.map(([, below]) => below)) };
}

/** The pieces of `[start, end)`, one for each style. */
export function piecesOf(
  text: string,
  runs: readonly StyledRun[],
  start: number,
  end: number,
  measure: Measure,
): Piece[] {
  const pieces: Piece[] = [];
  for (const run of runs) {
    const from = Math.max(start, run.start),
      to = Math.min(end, run.start + run.length);
    if (from >= to) continue;
    const slice = text.slice(from, to);
    pieces.push({
      ...{ text: slice, style: run.style, start: from, length: to - from },
      width: measure(slice, run.style),
    });
  }
  return pieces;
}
export const totalWidth = (pieces: readonly Piece[]): number =>
  pieces.reduce((sum, piece) => sum + piece.width, 0);

/** The first `count` characters of a piece, or those after them. */
export function cutPiece(piece: Piece, from: number, to: number, measure: Measure): Piece {
  if (from <= 0 && to >= piece.length) return piece;
  const text = piece.text.slice(from, to);
  return {
    ...{ text, style: piece.style, start: piece.start + from, length: text.length },
    width: measure(text, piece.style),
  };
}
