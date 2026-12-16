import type { Rect } from "./view-data";

/** UIViewAutoresizing: which parts of a view's frame follow its superview's size. */
const Flexible = {
  LeftMargin: 1,
  Width: 2,
  RightMargin: 4,
  TopMargin: 8,
  Height: 16,
  BottomMargin: 32,
} as const;
type Span = readonly [start: number, length: number];
type Size = readonly [width: number, height: number];

/** Shares the change of one axis between its flexible parts, in proportion to their sizes. */
function resizeSpan(
  [start, length]: Span,
  before: number,
  after: number,
  flexible: readonly [leading: boolean, length: boolean, trailing: boolean],
): Span {
  const sizes = [start, length, before - start - length];
  const count = flexible.filter(Boolean).length;
  if (!count || before === after) return [start, length];
  const total = sizes.reduce((sum, size, index) => (flexible[index] ? sum + size : sum), 0);
  const grown = (index: 0 | 1) => {
    const size = sizes[index] ?? 0;
    if (!flexible[index]) return size;
    return size + (after - before) * (total ? size / total : 1 / count);
  };
  return [grown(0), Math.max(0, grown(1))];
}
/** A subview's frame after its superview changed size. */
export function autoresized(frame: Rect, mask: number, before: Size, after: Size): Rect {
  const [x, y, width, height] = frame;
  const has = (part: number) => (mask & part) !== 0;
  const [left, newWidth] = resizeSpan([x, width], before[0], after[0], [
    has(Flexible.LeftMargin),
    has(Flexible.Width),
    has(Flexible.RightMargin),
  ]);
  const [top, newHeight] = resizeSpan([y, height], before[1], after[1], [
    has(Flexible.TopMargin),
    has(Flexible.Height),
    has(Flexible.BottomMargin),
  ]);
  return [left, top, newWidth, newHeight];
}
