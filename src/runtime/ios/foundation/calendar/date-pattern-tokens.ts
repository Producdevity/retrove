import { meridiem, symbolValues } from "./symbols";

/** Quoted text, a run of one pattern letter, or any other single character. */
export const PATTERN_TOKEN = /'(?:[^']|'')*'|([A-Za-z])\1*|./gsu;
export const QUOTE = "'";
export const ESCAPED_QUOTE = "''";
export const Width = { Pair: 2, Short: 3, Long: 4, Narrow: 5 } as const;
export const HOURS_PER_HALF_DAY = 12;

/** Locale identifier plus the symbol arrays a client replaced. */
export interface DateSymbols {
  readonly identifier: string;
  readonly overrides: ReadonlyMap<string, readonly string[]>;
}

export const patternTokens = (pattern: string): string[] => pattern.match(PATTERN_TOKEN) ?? [];

/** The text a quoted token stands for, or undefined for a pattern letter or plain character. */
export function literalOf(token: string): string | undefined {
  if (token === ESCAPED_QUOTE) return QUOTE;
  if (token.startsWith(QUOTE)) return token.slice(1, -1).replaceAll(ESCAPED_QUOTE, QUOTE);
  return /^[A-Za-z]/u.test(token) ? undefined : token;
}

export function symbolNames(symbols: DateSymbols, selector: string): readonly string[] {
  return symbols.overrides.get(selector) ?? symbolValues(selector, symbols.identifier) ?? [];
}

export function meridiemName(symbols: DateSymbols, afternoon: boolean): string {
  const override = symbols.overrides.get(afternoon ? "PMSymbol" : "AMSymbol")?.[0];
  return override ?? meridiem(afternoon, symbols.identifier);
}

const SELECTORS = {
  month: {
    format: ["monthSymbols", "shortMonthSymbols", "veryShortMonthSymbols"],
    standalone: [
      "standaloneMonthSymbols",
      "shortStandaloneMonthSymbols",
      "veryShortStandaloneMonthSymbols",
    ],
  },
  weekday: {
    format: ["weekdaySymbols", "shortWeekdaySymbols", "veryShortWeekdaySymbols"],
    standalone: [
      "standaloneWeekdaySymbols",
      "shortStandaloneWeekdaySymbols",
      "veryShortStandaloneWeekdaySymbols",
    ],
  },
  quarter: {
    format: ["quarterSymbols", "shortQuarterSymbols"],
    standalone: ["standaloneQuarterSymbols", "shortStandaloneQuarterSymbols"],
  },
} as const;
const WIDTH_ORDER: readonly number[] = [Width.Long, Width.Short, Width.Narrow];

/** The symbol array a month, weekday, quarter or era letter of the given width draws from. */
export function selectorFor(
  kind: "month" | "weekday" | "quarter" | "era",
  width: number,
  standalone: boolean,
): string {
  if (kind === "era") return width >= Width.Long ? "longEraSymbols" : "eraSymbols";
  const list = SELECTORS[kind][standalone ? "standalone" : "format"];
  const index = Math.max(WIDTH_ORDER.indexOf(Math.min(width, Width.Narrow)), 0);
  return list[Math.min(index, list.length - 1)] ?? list[0];
}
