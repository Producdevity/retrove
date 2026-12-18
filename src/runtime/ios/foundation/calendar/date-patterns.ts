import { languageTag, symbolValues } from "./symbols";
import { Width } from "./date-pattern-tokens";

/** NSDateFormatterStyle values; None omits the part. */
export const DateStyle = { None: 0, Short: 1, Medium: 2, Long: 3, Full: 4 } as const;
const INTL_STYLES = [undefined, "short", "medium", "long", "full"] as const;
/** 2001-03-04 05:06:07 UTC, a Sunday whose fields show every padding rule. */
const PROBE = Date.parse("2001-03-04T05:06:07Z");
const PROBE_MONTH_INDEX = 2;
const PROBE_WEEKDAY_INDEX = 0;
const PADDED_WIDTH = Width.Pair;
const LETTERS = /[A-Za-z]+/gu;
const NUMBER = /^\d+$/u;
const MONTH_STYLES = ["numeric", "2-digit", "short", "long", "narrow"] as const;
const HOUR_LETTERS: Readonly<Record<string, string>> = { h11: "K", h12: "h", h23: "H", h24: "k" };
const MONTH_SELECTORS = ["monthSymbols", "shortMonthSymbols", "veryShortMonthSymbols"];
const WEEKDAY_SELECTORS = ["weekdaySymbols", "shortWeekdaySymbols", "veryShortWeekdaySymbols"];
const NAME_WIDTHS = [Width.Long, Width.Short, Width.Narrow];

interface Probe {
  readonly parts: Intl.DateTimeFormatPart[];
  readonly hourCycle: string | undefined;
}

function probe(tag: string, options: Intl.DateTimeFormatOptions): Probe {
  const formatter = new Intl.DateTimeFormat(tag, { ...options, timeZone: "UTC" });
  return {
    parts: formatter.formatToParts(new Date(PROBE)),
    hourCycle: formatter.resolvedOptions().hourCycle,
  };
}

const quoted = (text: string): string =>
  text.replaceAll("'", "''").replace(LETTERS, (word) => `'${word}'`);

/** The letters for a name, repeated to the width of the symbol list that contains it. */
function nameLetters(
  letter: string,
  selectors: readonly string[],
  index: number,
  value: string,
  tag: string,
): string {
  const found = selectors.findIndex((selector) => symbolValues(selector, tag)?.[index] === value);
  return letter.repeat(NAME_WIDTHS[Math.max(found, 0)] ?? Width.Long);
}

function partPattern(part: Intl.DateTimeFormatPart, current: Probe, tag: string): string {
  const { value } = part;
  const padded = value.length >= PADDED_WIDTH;
  switch (part.type) {
    case "literal":
      return quoted(value);
    case "year":
      return padded && value.length === PADDED_WIDTH ? "yy" : "y";
    case "month":
      return NUMBER.test(value)
        ? padded
          ? "MM"
          : "M"
        : nameLetters("M", MONTH_SELECTORS, PROBE_MONTH_INDEX, value, tag);
    case "day":
      return padded ? "dd" : "d";
    case "weekday":
      return nameLetters("E", WEEKDAY_SELECTORS, PROBE_WEEKDAY_INDEX, value, tag);
    case "hour":
      return (HOUR_LETTERS[current.hourCycle ?? "h12"] ?? "h").repeat(padded ? PADDED_WIDTH : 1);
    case "minute":
      return "mm";
    case "second":
      return "ss";
    case "dayPeriod":
      return "a";
    case "era":
      return "G";
    case "timeZoneName":
      return "z";
    case "fractionalSecond":
      return "S".repeat(value.length);
    default:
      return quoted(value);
  }
}

function derive(tag: string, options: Intl.DateTimeFormatOptions): string {
  const current = probe(tag, options);
  return current.parts.map((part) => partPattern(part, current, tag)).join("");
}

/** The Unicode pattern a locale uses for a pair of NSDateFormatterStyle values. */
export function patternForStyles(dateStyle: number, timeStyle: number, identifier: string): string {
  const date = INTL_STYLES[dateStyle],
    time = INTL_STYLES[timeStyle];
  if (!date && !time) return "";
  const options: Intl.DateTimeFormatOptions = {};
  if (date) options.dateStyle = date;
  if (time) options.timeStyle = time;
  return derive(languageTag(identifier), options);
}

const FIELD_OPTIONS: Readonly<Record<string, (width: number) => Intl.DateTimeFormatOptions>> = {
  G: (width) => ({ era: width >= Width.Long ? "long" : "short" }),
  y: (width) => ({ year: width === PADDED_WIDTH ? "2-digit" : "numeric" }),
  M: (width) => ({ month: MONTH_STYLES[Math.min(width, MONTH_STYLES.length) - 1] ?? "numeric" }),
  d: (width) => ({ day: width === PADDED_WIDTH ? "2-digit" : "numeric" }),
  E: (width) => ({
    weekday: width >= Width.Narrow ? "narrow" : width === Width.Long ? "long" : "short",
  }),
  H: () => ({ hour: "numeric", hour12: false }),
  h: () => ({ hour: "numeric", hour12: true }),
  j: () => ({ hour: "numeric" }),
  m: () => ({ minute: "numeric" }),
  s: () => ({ second: "numeric" }),
  z: (width) => ({ timeZoneName: width >= Width.Long ? "long" : "short" }),
};

/** The pattern a locale uses for a skeleton such as "yMMMd", as CFDateFormatterCreateDateFormatFromTemplate. */
export function patternForTemplate(template: string, identifier: string): string {
  const options: Intl.DateTimeFormatOptions = {};
  for (const run of template.match(/([A-Za-z])\1*/gu) ?? [])
    Object.assign(options, FIELD_OPTIONS[run[0] ?? ""]?.(run.length));
  return Object.keys(options).length ? derive(languageTag(identifier), options) : "";
}
