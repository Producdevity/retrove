/** NSLayoutAttribute. */
export const Attribute = {
  None: 0,
  Left: 1,
  Right: 2,
  Top: 3,
  Bottom: 4,
  Leading: 5,
  Trailing: 6,
  Width: 7,
  Height: 8,
  CenterX: 9,
  CenterY: 10,
  Baseline: 11,
} as const;
export type AttributeValue = (typeof Attribute)[keyof typeof Attribute];

/** UILayoutPriority. */
export const Priority = { Required: 1000, DefaultHigh: 750, DefaultLow: 250, Fitting: 50 } as const;

/** UILayoutConstraintAxis. */
export const Axis = { Horizontal: 0, Vertical: 1 } as const;

/** NSLayoutFormatOptions: alignment is `1 << attribute`; direction sits above bit 16. */
const DIRECTION_SHIFT = 16;
const Direction = { LeftToRight: 1, RightToLeft: 2 } as const;
export const FormatOption = {
  DirectionMask: (Direction.LeftToRight | Direction.RightToLeft) << DIRECTION_SHIFT,
  LeftToRight: Direction.LeftToRight << DIRECTION_SHIFT,
  RightToLeft: Direction.RightToLeft << DIRECTION_SHIFT,
} as const;

export const STANDARD_SPACING = 8;
export const UNBOUNDED_EXTENT = 10_000;
/** The marker for no intrinsic metric in UIViewNoIntrinsicMetric. */
export const NO_INTRINSIC_METRIC = -1;
