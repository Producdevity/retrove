/** CTParagraphStyle values, by CTParagraphStyleSpecifier. */
export const Specifier = {
  Alignment: 0,
  FirstLineHeadIndent: 1,
  HeadIndent: 2,
  TailIndent: 3,
  TabStops: 4,
  DefaultTabInterval: 5,
  LineBreakMode: 6,
  LineHeightMultiple: 7,
  MaximumLineHeight: 8,
  MinimumLineHeight: 9,
  LineSpacing: 10,
  ParagraphSpacing: 11,
  ParagraphSpacingBefore: 12,
  BaseWritingDirection: 13,
  MaximumLineSpacing: 14,
  MinimumLineSpacing: 15,
  LineSpacingAdjustment: 16,
} as const;
export const Alignment = { Left: 0, Right: 1, Center: 2, Justified: 3, Natural: 4 } as const;
export const BreakMode = {
  WordWrapping: 0,
  CharWrapping: 1,
  Clipping: 2,
  TruncatingHead: 3,
  TruncatingTail: 4,
  TruncatingMiddle: 5,
} as const;
const NATURAL_DIRECTION = -1;

/** The set values of a style, a number for each specifier; tab stops are a CFArray. */
export type ParagraphStyle = ReadonlyMap<number, number>;

const DEFAULTS: ParagraphStyle = new Map<number, number>([
  [Specifier.Alignment, Alignment.Natural],
  [Specifier.BaseWritingDirection, NATURAL_DIRECTION],
]);
export function styleValue(style: ParagraphStyle | undefined, specifier: number): number {
  return style?.get(specifier) ?? DEFAULTS.get(specifier) ?? 0;
}

/** Where the lines of a paragraph start and end within `width`. */
export function lineSpan(
  style: ParagraphStyle | undefined,
  width: number,
  first: boolean,
): { readonly x: number; readonly width: number } {
  const x = styleValue(style, first ? Specifier.FirstLineHeadIndent : Specifier.HeadIndent),
    tail = styleValue(style, Specifier.TailIndent);
  const end = tail > 0 ? tail : width + tail;
  return { x, width: Math.max(0, end - x) };
}
/** The height above the baseline a style gives a line that needs `above` and `below`. */
export function styledAbove(
  style: ParagraphStyle | undefined,
  above: number,
  below: number,
): number {
  const multiple = styleValue(style, Specifier.LineHeightMultiple),
    maximum = styleValue(style, Specifier.MaximumLineHeight),
    minimum = styleValue(style, Specifier.MinimumLineHeight);
  let height = (above + below) * (multiple > 0 ? multiple : 1);
  if (maximum > 0) height = Math.min(height, maximum);
  return Math.max(height, minimum) - below;
}
/** The space between two lines of a paragraph. */
export function lineGapBetween(style: ParagraphStyle | undefined): number {
  const maximum = styleValue(style, Specifier.MaximumLineSpacing),
    spacing = Math.max(
      styleValue(style, Specifier.LineSpacing),
      styleValue(style, Specifier.MinimumLineSpacing),
    );
  return (
    (maximum > 0 ? Math.min(spacing, maximum) : spacing) +
    styleValue(style, Specifier.LineSpacingAdjustment)
  );
}
