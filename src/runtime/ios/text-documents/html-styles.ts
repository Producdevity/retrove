import type { RGBA } from "../../graphics/core-graphics/colors/model";
import { parseColor } from "./colors";
import { Alignment, type TextFormat } from "./model";
import type { Declaration } from "./style-rules";

/** The style of an element; all but the margins of its box is inherited. */
export interface ElementStyle {
  readonly text: TextFormat;
  readonly alignment: number;
  readonly indent: number;
  readonly lineHeight: number;
  readonly preserve: boolean;
  readonly marker: string;
  readonly direction: number | undefined;
  readonly transform: string;
  /** The inset of the lines, added up over the enclosing elements. */
  readonly left: number;
  readonly right: number;
  readonly before: number;
  readonly after: number;
  readonly block: boolean;
  readonly hidden: boolean;
}
export const BODY_SIZE = 12;
/** The sizes of `<font size>` 1 to 7, and of the CSS keywords from x-small on. */
export const FONT_SIZES: readonly number[] = "9 10 12 14 18 24 36".split(" ").map(Number);
const SIZE_KEYWORDS = ["x-small", "small", "medium", "large", "x-large", "xx-large"];
const RELATIVE_STEP = 1.2;
const X_HEIGHT = 0.5;
const BOLD_WEIGHT = 600;
const PERCENT = 100;
const Shift = { Sub: 5, Super: 3 } as const;
export const Direction = { LeftToRight: 0, RightToLeft: 1 } as const;
const PIXELS_PER_INCH = 96;
const PerInch = { Point: 72, Pica: 6, Centimeter: 2.54, Millimeter: 25.4 } as const;
/** How many points a unit is. A CSS pixel comes out as one point. */
const UNITS: Readonly<Record<string, number>> = {
  ...{ px: 1, "": 1, rem: BODY_SIZE, in: PIXELS_PER_INCH },
  pt: PIXELS_PER_INCH / PerInch.Point,
  pc: PIXELS_PER_INCH / PerInch.Pica,
  cm: PIXELS_PER_INCH / PerInch.Centimeter,
  mm: PIXELS_PER_INCH / PerInch.Millimeter,
};
const ALIGNMENTS: Readonly<Record<string, number>> = {
  left: Alignment.Left,
  center: Alignment.Center,
  "-webkit-center": Alignment.Center,
  right: Alignment.Right,
  justify: Alignment.Justified,
  start: Alignment.Natural,
};
export const alignmentNamed = (name: string | undefined): number | undefined =>
  ALIGNMENTS[name?.trim().toLowerCase() ?? ""];

export const ROOT_STYLE: ElementStyle = {
  text: {
    ...{ families: ["TimesNewRomanPSMT"], size: BODY_SIZE, bold: false, italic: false },
    ...{ color: [0, 0, 0, 1], underline: false, strike: false, rise: 0, kern: 0 },
  },
  ...{ alignment: Alignment.Natural, indent: 0, lineHeight: 0, preserve: false, marker: "" },
  ...{ direction: undefined, transform: "none", left: 0, right: 0, before: 0, after: 0 },
  ...{ block: false, hidden: false },
};

/** A CSS length in points; `whole` is what 100% is. */
export function cssLength(value: string, size: number, whole = size): number | undefined {
  const [, digits, unit = ""] = /^([-+]?(?:\d+\.?\d*|\.\d+))([a-z]*|%)$/iu.exec(value.trim()) ?? [];
  if (digits === undefined) return undefined;
  const number = parseFloat(digits);
  if (unit === "%") return (number / PERCENT) * whole;
  if (unit === "em") return number * size;
  if (unit === "ex") return number * size * X_HEIGHT;
  const scale = UNITS[unit.toLowerCase()];
  return scale === undefined ? undefined : number * scale;
}
function fontSize(value: string, parent: number): number | undefined {
  const name = value.toLowerCase(),
    keyword = SIZE_KEYWORDS.indexOf(name);
  if (keyword >= 0) return FONT_SIZES[keyword];
  if (name === "xx-small") return FONT_SIZES[0];
  if (name === "smaller") return parent / RELATIVE_STEP;
  if (name === "larger") return parent * RELATIVE_STEP;
  const size = cssLength(value, parent);
  return size && size > 0 ? size : undefined;
}
const boldness = (value: string, inherited: boolean): boolean | undefined => {
  if (/^bold(?:er)?$/iu.test(value)) return true;
  if (/^(?:normal|lighter)$/iu.test(value)) return false;
  return /^\d+$/u.test(value) ? Number(value) >= BOLD_WEIGHT : inherited;
};
export const familyList = (value: string): string[] =>
  value
    .split(",")
    .map((name) => name.trim().replace(/^(["'])(.*)\1$/u, "$2"))
    .filter(Boolean);

type Change = Partial<ElementStyle>;
type Property = (value: string, style: ElementStyle, parent: ElementStyle) => Change | undefined;

const text = (style: ElementStyle, change: Partial<TextFormat>): Change => ({
  text: { ...style.text, ...change },
});
const colored =
  (name: "color" | "background"): Property =>
  (value, style) => {
    const found: RGBA | undefined = parseColor(value);
    if (!found) return undefined;
    const [, , , alpha] = found;
    return text(style, { [name]: name === "background" && !alpha ? undefined : found });
  };
/** Margins and paddings: those beside the lines add to what encloses them. */
const inset =
  (side: "left" | "right"): Property =>
  (value, style) => {
    const length = cssLength(value, style.text.size, 0);
    return length ? { [side]: style[side] + length } : undefined;
  };
const spacing =
  (side: "before" | "after"): Property =>
  (value, style) => ({ [side]: Math.max(0, cssLength(value, style.text.size, 0) ?? 0) });

/** `font: italic bold 12px/14px Georgia, serif`. */
const FONT =
  /^(.*?)([\d.]+(?:px|pt|em|rem|%)|(?:x+-)?(?:small|large)|medium)(?:\s*\/\s*(\S+))?\s+(.+)$/iu;
const fontShorthand: Property = (value, style, parent) => {
  const [, words, size, height, families] = FONT.exec(value) ?? [];
  if (!size || !families) return undefined;
  const changed = text(style, {
    families: familyList(families),
    size: fontSize(size, parent.text.size) ?? style.text.size,
    bold: /\b(?:bold(?:er)?|[6-9]00)\b/iu.test(words ?? ""),
    italic: /\b(?:italic|oblique)\b/iu.test(words ?? ""),
  });
  return height ? { ...changed, ...lineHeight(height, { ...style, ...changed }, parent) } : changed;
};
const lineHeight: Property = (value, style) => {
  if (value === "normal") return { lineHeight: 0 };
  const plain = /^[\d.]+$/u.test(value);
  const height = plain ? Number(value) * style.text.size : cssLength(value, style.text.size);
  return height ? { lineHeight: height } : undefined;
};
const Sides = { Top: 0, Right: 1, Bottom: 2, Left: 3 } as const;
/** The four values of a margin written as one. */
const margin: Property = (value, style, parent) => {
  const values = value.split(/\s+/u),
    top = values[Sides.Top] ?? "0",
    right = values[Sides.Right] ?? top,
    bottom = values[Sides.Bottom] ?? top,
    left = values[Sides.Left] ?? right;
  return {
    ...spacing("before")(top, style, parent),
    ...spacing("after")(bottom, style, parent),
    ...inset("right")(right, style, parent),
    ...inset("left")(left, style, parent),
  };
};
const decoration: Property = (value, style, parent) =>
  text(style, {
    // A decoration of the parent runs through its children.
    underline: /\bunderline\b/iu.test(value) || parent.text.underline,
    strike: /\bline-through\b/iu.test(value) || parent.text.strike,
  });

const PROPERTIES: Readonly<Record<string, Property>> = {
  color: colored("color"),
  background: colored("background"),
  "background-color": colored("background"),
  font: fontShorthand,
  "font-family": (value, style) => text(style, { families: familyList(value) }),
  "font-size": (value, style, parent) =>
    text(style, { size: fontSize(value, parent.text.size) ?? style.text.size }),
  "font-weight": (value, style) =>
    text(style, { bold: boldness(value, style.text.bold) ?? style.text.bold }),
  "font-style": (value, style) => text(style, { italic: /^(?:italic|oblique)$/iu.test(value) }),
  "text-decoration": decoration,
  "text-decoration-line": decoration,
  "letter-spacing": (value, style) => text(style, { kern: cssLength(value, style.text.size) ?? 0 }),
  "vertical-align": (value, style, parent) => verticalAlign(value, style, parent),
  "text-align": (value) => {
    const alignment = alignmentNamed(value);
    return alignment === undefined ? undefined : { alignment };
  },
  "text-indent": (value, style) => ({ indent: cssLength(value, style.text.size, 0) ?? 0 }),
  "text-transform": (value) => ({ transform: value.toLowerCase() }),
  "line-height": lineHeight,
  margin,
  "margin-top": spacing("before"),
  "margin-bottom": spacing("after"),
  "margin-left": inset("left"),
  "margin-right": inset("right"),
  "padding-left": inset("left"),
  "padding-right": inset("right"),
  "white-space": (value) => ({ preserve: /^pre/iu.test(value) }),
  "list-style": (value) => ({ marker: value.toLowerCase().split(/\s+/u)[0] ?? "" }),
  "list-style-type": (value) => ({ marker: value.toLowerCase() }),
  direction: (value) => ({
    direction: value === "rtl" ? Direction.RightToLeft : Direction.LeftToRight,
  }),
  display: (value) => ({
    hidden: value === "none",
    block: !/^(?:none|inline)/iu.test(value),
  }),
};
export const verticalAlign: Property = (value, style, { text: { size, rise } }) => {
  if (value === "super") return text(style, { rise: rise + size / Shift.Super });
  if (value === "sub") return text(style, { rise: rise - size / Shift.Sub });
  return undefined;
};
/** Font properties first, since lengths in em depend on the size. */
const order = ({ name }: Declaration): number => Number(!name.startsWith("font"));

export function applyDeclarations(
  start: ElementStyle,
  parent: ElementStyle,
  declarations: readonly Declaration[],
): ElementStyle {
  return declarations
    .toSorted((first, second) => order(first) - order(second))
    .reduce(
      (style, { name, value }) => ({ ...style, ...PROPERTIES[name]?.(value, style, parent) }),
      start,
    );
}
