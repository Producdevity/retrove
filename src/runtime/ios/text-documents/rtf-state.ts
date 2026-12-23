import type { RGBA } from "../../graphics/core-graphics/colors/model";
import type { TabStop } from "../uikit/text/layout";
import { Alignment, type ParagraphFormat, type TextFormat } from "./model";

export const TWIPS = 20;
export const HALF = 2;
/** Line spacing is in 240ths of a line. */
export const LINE_UNITS = 240;
const DEFAULT_HALF_POINTS = 24;
export const DEFAULT_FAMILY = "Helvetica";
export interface RtfFont {
  name: string;
  page: number | undefined;
}
export interface RtfTables {
  readonly fonts: Map<number, RtfFont>;
  readonly colors: Array<RGBA | undefined>;
}
/** The control words in effect, as the file has them. A group ends with those it began with. */
export interface RtfState {
  readonly destination: "text" | "fonts" | "colors" | "link" | "skipped";
  readonly font: number;
  readonly halfPoints: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly strike: boolean;
  readonly color: number;
  readonly background: number;
  /** Twentieths of a point between characters. */
  readonly expansion: number;
  /** Half points above the baseline. */
  readonly rise: number;
  readonly hidden: boolean;
  readonly link: string | undefined;
  /** How many characters stand in for one written with \u. */
  readonly substitutes: number;
  readonly alignment: number;
  readonly left: number;
  readonly right: number;
  readonly first: number;
  readonly before: number;
  readonly after: number;
  readonly line: number;
  readonly multiple: boolean;
  readonly leading: number;
  readonly direction: number | undefined;
  readonly tabs: readonly TabStop[];
  readonly tabAlignment: number;
}
export const PLAIN = {
  ...{ halfPoints: DEFAULT_HALF_POINTS, bold: false, italic: false, underline: false },
  ...{ strike: false, color: 0, background: 0, expansion: 0, rise: 0, hidden: false },
};
export const DEFAULT_PARAGRAPH = {
  ...{ alignment: Alignment.Natural, left: 0, right: 0, first: 0, before: 0, after: 0 },
  ...{ line: 0, multiple: false, leading: 0, direction: undefined, tabs: [], tabAlignment: 0 },
};
export const INITIAL: RtfState = {
  ...{ destination: "text", font: 0, link: undefined, substitutes: 1 },
  ...PLAIN,
  ...DEFAULT_PARAGRAPH,
};

export const textFormat = (state: RtfState, { fonts, colors }: RtfTables): TextFormat => ({
  families: [fonts.get(state.font)?.name || DEFAULT_FAMILY],
  size: state.halfPoints / HALF,
  ...{ bold: state.bold, italic: state.italic, underline: state.underline },
  ...{ strike: state.strike, link: state.link, rise: state.rise / HALF },
  color: colors[state.color],
  background: colors[state.background],
  kern: state.expansion / TWIPS,
});
export function paragraphFormat(state: RtfState): ParagraphFormat {
  const spacing = state.line / TWIPS,
    exact = !state.multiple && spacing < 0 ? -spacing : 0;
  return {
    alignment: state.alignment,
    before: state.before / TWIPS,
    after: state.after / TWIPS,
    firstIndent: (state.left + state.first) / TWIPS,
    headIndent: state.left / TWIPS,
    tailIndent: state.right ? -state.right / TWIPS : 0,
    lineSpacing: state.leading / TWIPS,
    // A single line is what there is without a multiple.
    heightMultiple:
      state.multiple && state.line !== LINE_UNITS ? Math.abs(state.line) / LINE_UNITS : 0,
    minimumLineHeight: state.multiple ? 0 : exact || spacing,
    maximumLineHeight: exact,
    direction: state.direction,
    tabs: state.tabs,
  };
}

type Change = (value: number | undefined, state: RtfState) => Partial<RtfState>;
const flag =
  (name: "bold" | "italic" | "underline" | "strike" | "hidden"): Change =>
  (value) => ({ [name]: value !== 0 });
const amount =
  (
    name:
      | "font"
      | "halfPoints"
      | "color"
      | "background"
      | "expansion"
      | "left"
      | "right"
      | "first"
      | "before"
      | "after"
      | "line"
      | "leading",
  ): Change =>
  (value = 0) => ({ [name]: value });
const aligned =
  (alignment: number): Change =>
  () => ({ alignment });
const tabsAligned =
  (tabAlignment: number): Change =>
  () => ({ tabAlignment });
const DEFAULT_RISE = 6;
const Written = { LeftToRight: 0, RightToLeft: 1 } as const;

/** What control words do to the state. */
export const CHANGES: Readonly<Record<string, Change>> = {
  ...{ b: flag("bold"), i: flag("italic"), ul: flag("underline"), uld: flag("underline") },
  ...{ uldb: flag("underline"), ulw: flag("underline"), strike: flag("strike") },
  ...{ striked: flag("strike"), v: flag("hidden") },
  ulnone: () => ({ underline: false }),
  ...{ f: amount("font"), cf: amount("color"), cb: amount("background") },
  ...{ chcbpat: amount("background"), highlight: amount("background") },
  fs: (value) => ({ halfPoints: value || PLAIN.halfPoints }),
  expndtw: amount("expansion"),
  up: (value = DEFAULT_RISE) => ({ rise: value }),
  dn: (value = DEFAULT_RISE) => ({ rise: -value }),
  super: (_, { halfPoints }) => ({ rise: Math.round(halfPoints * SUPER_RISE) }),
  sub: (_, { halfPoints }) => ({ rise: -Math.round(halfPoints * SUB_DROP) }),
  nosupersub: () => ({ rise: 0 }),
  plain: () => PLAIN,
  pard: () => DEFAULT_PARAGRAPH,
  ...{ ql: aligned(Alignment.Left), qc: aligned(Alignment.Center) },
  ...{ qr: aligned(Alignment.Right), qj: aligned(Alignment.Justified) },
  qnatural: aligned(Alignment.Natural),
  ...{ li: amount("left"), ri: amount("right"), fi: amount("first") },
  ...{ sb: amount("before"), sa: amount("after"), sl: amount("line") },
  slmult: (value) => ({ multiple: value === 1 }),
  slleading: amount("leading"),
  ltrpar: () => ({ direction: Written.LeftToRight }),
  rtlpar: () => ({ direction: Written.RightToLeft }),
  ...{ tqc: tabsAligned(Alignment.Center), tqr: tabsAligned(Alignment.Right) },
  tqdec: tabsAligned(Alignment.Right),
  tx: (value = 0, { tabs, tabAlignment }) => ({
    tabs: [...tabs, { location: value / TWIPS, alignment: tabAlignment }],
    tabAlignment: 0,
  }),
  uc: (value = 1) => ({ substitutes: value }),
};
const SUPER_RISE = 0.33;
const SUB_DROP = 0.2;
