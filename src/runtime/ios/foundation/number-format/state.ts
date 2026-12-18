/** NSNumberFormatterStyle. */
export const Style = {
  None: 0,
  Decimal: 1,
  Currency: 2,
  Percent: 3,
  Scientific: 4,
  SpellOut: 5,
} as const;
/** NSNumberFormatterRoundingMode. */
export const RoundingMode = {
  Ceiling: 0,
  Floor: 1,
  Down: 2,
  Up: 3,
  HalfEven: 4,
  HalfDown: 5,
  HalfUp: 6,
} as const;
/** NSNumberFormatterPadPosition. */
export const PaddingPosition = {
  BeforePrefix: 0,
  AfterPrefix: 1,
  BeforeSuffix: 2,
  AfterSuffix: 3,
} as const;

export const TEXT_KEYS = [
  "decimalSeparator",
  "groupingSeparator",
  "currencyDecimalSeparator",
  "currencyGroupingSeparator",
  "currencySymbol",
  "internationalCurrencySymbol",
  "currencyCode",
  "percentSymbol",
  "perMillSymbol",
  "minusSign",
  "plusSign",
  "exponentSymbol",
  "positiveInfinitySymbol",
  "negativeInfinitySymbol",
  "notANumberSymbol",
  "zeroSymbol",
  "positivePrefix",
  "positiveSuffix",
  "negativePrefix",
  "negativeSuffix",
  "paddingCharacter",
] as const;
export type TextKey = (typeof TEXT_KEYS)[number];

export interface NumberState {
  style: number;
  /** Retained NSLocale; 0 stands for the current locale. */
  locale: number;
  text: Map<TextKey, string>;
  minimumInteger: number | undefined;
  maximumInteger: number | undefined;
  minimumFraction: number | undefined;
  maximumFraction: number | undefined;
  minimumSignificant: number | undefined;
  maximumSignificant: number | undefined;
  significant: boolean;
  grouping: boolean | undefined;
  groupingSize: number | undefined;
  secondaryGroupingSize: number | undefined;
  roundingMode: number;
  /** 0 means no rounding increment. */
  roundingIncrement: number;
  multiplier: number | undefined;
  formatWidth: number;
  paddingPosition: number;
  alwaysDecimal: boolean;
  lenient: boolean;
  allowsFloats: boolean;
}

export function newState(style: number = Style.None): NumberState {
  return {
    style,
    locale: 0,
    text: new Map(),
    minimumInteger: undefined,
    maximumInteger: undefined,
    minimumFraction: undefined,
    maximumFraction: undefined,
    minimumSignificant: undefined,
    maximumSignificant: undefined,
    significant: false,
    grouping: undefined,
    groupingSize: undefined,
    secondaryGroupingSize: undefined,
    roundingMode: RoundingMode.HalfEven,
    roundingIncrement: 0,
    multiplier: undefined,
    formatWidth: 0,
    paddingPosition: PaddingPosition.BeforePrefix,
    alwaysDecimal: false,
    lenient: false,
    allowsFloats: true,
  };
}

const AFFIX_KEYS: readonly TextKey[] = [
  "positivePrefix",
  "positiveSuffix",
  "negativePrefix",
  "negativeSuffix",
];

/** A style change replaces the format but keeps symbols, locale and rounding choices. */
export function applyStyle(state: NumberState, style: number): void {
  state.style = style;
  for (const key of AFFIX_KEYS) state.text.delete(key);
  Object.assign(state, {
    minimumInteger: undefined,
    maximumInteger: undefined,
    minimumFraction: undefined,
    maximumFraction: undefined,
    minimumSignificant: undefined,
    maximumSignificant: undefined,
    significant: false,
    grouping: undefined,
    groupingSize: undefined,
    secondaryGroupingSize: undefined,
    multiplier: undefined,
    alwaysDecimal: false,
  });
}
