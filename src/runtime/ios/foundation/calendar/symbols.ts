import { DEFAULT_LANGUAGE } from "../host/constants";

/** Month and weekday names come from 2001, whose 7 January is a Sunday. */
const NAME_YEAR = 2001;
const FIRST_SUNDAY = 7;
const MID_MONTH = 15;
const MONTHS = 12;
const WEEKDAYS = 7;
const AFTERNOON_HOUR = 13;
const MORNING_HOUR = 1;
const BEFORE_COMMON_ERA_YEAR = 0;
const FIRST_QUARTER = 1;
const QUARTERS = 4;
type Width = "long" | "short" | "narrow";
interface SymbolSpec {
  kind: "month" | "weekday" | "quarter" | "era" | "meridiem";
  width: Width;
  standalone: boolean;
}
const spec = (kind: SymbolSpec["kind"], width: Width, standalone = false): SymbolSpec => ({
  kind,
  width,
  standalone,
});
/** NSCalendar and NSDateFormatter symbol selectors with the CLDR style each one names. */
export const SYMBOLS: Readonly<Record<string, SymbolSpec>> = {
  monthSymbols: spec("month", "long"),
  shortMonthSymbols: spec("month", "short"),
  veryShortMonthSymbols: spec("month", "narrow"),
  standaloneMonthSymbols: spec("month", "long", true),
  shortStandaloneMonthSymbols: spec("month", "short", true),
  veryShortStandaloneMonthSymbols: spec("month", "narrow", true),
  weekdaySymbols: spec("weekday", "long"),
  shortWeekdaySymbols: spec("weekday", "short"),
  veryShortWeekdaySymbols: spec("weekday", "narrow"),
  standaloneWeekdaySymbols: spec("weekday", "long", true),
  shortStandaloneWeekdaySymbols: spec("weekday", "short", true),
  veryShortStandaloneWeekdaySymbols: spec("weekday", "narrow", true),
  quarterSymbols: spec("quarter", "long"),
  shortQuarterSymbols: spec("quarter", "short"),
  standaloneQuarterSymbols: spec("quarter", "long", true),
  shortStandaloneQuarterSymbols: spec("quarter", "short", true),
  eraSymbols: spec("era", "short"),
  longEraSymbols: spec("era", "long"),
};
const ORDINALS = ["1st", "2nd", "3rd", "4th"] as const;
const cache = new Map<string, readonly string[]>();

/** The BCP 47 tag for an ICU identifier such as "en_US"; unknown tags fall back to English. */
export function languageTag(identifier: string): string {
  const tag = (identifier.split("@")[0] ?? "").replaceAll("_", "-");
  try {
    return new Intl.DateTimeFormat(tag || DEFAULT_LANGUAGE).resolvedOptions().locale;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

function part(
  tag: string,
  options: Intl.DateTimeFormatOptions,
  date: Date,
  type: Intl.DateTimeFormatPartTypes,
): string {
  const formatter = new Intl.DateTimeFormat(tag, { ...options, timeZone: "UTC" });
  return formatter.formatToParts(date).find((entry) => entry.type === type)?.value ?? "";
}
function names(tag: string, value: SymbolSpec): string[] {
  const context: Intl.DateTimeFormatOptions = value.standalone ? {} : { day: "numeric" };
  if (value.kind === "month")
    return Array.from({ length: MONTHS }, (_, index) =>
      part(
        tag,
        { month: value.width, ...context },
        new Date(Date.UTC(NAME_YEAR, index, MID_MONTH)),
        "month",
      ),
    );
  return Array.from({ length: WEEKDAYS }, (_, index) =>
    part(
      tag,
      { weekday: value.width, ...context },
      new Date(Date.UTC(NAME_YEAR, 0, FIRST_SUNDAY + index)),
      "weekday",
    ),
  );
}
function eras(tag: string, width: Width): string[] {
  const before = new Date(0);
  before.setUTCFullYear(BEFORE_COMMON_ERA_YEAR, 0, 1);
  const after = new Date(0);
  after.setUTCFullYear(NAME_YEAR, 0, 1);
  return [before, after].map((date) => part(tag, { era: width, year: "numeric" }, date, "era"));
}
/** CLDR quarter names are not exposed by Intl; these are the English ones. */
function quarters(width: Width): string[] {
  return Array.from({ length: QUARTERS }, (_, index) =>
    width === "long" ? `${ORDINALS[index]} quarter` : `Q${index + FIRST_QUARTER}`,
  );
}

export function symbolValues(selector: string, identifier: string): readonly string[] | undefined {
  const value = SYMBOLS[selector];
  if (!value) return undefined;
  const tag = languageTag(identifier);
  const key = `${selector}:${tag}`;
  let result = cache.get(key);
  if (!result) {
    if (value.kind === "quarter") result = quarters(value.width);
    else if (value.kind === "era") result = eras(tag, value.width);
    else result = names(tag, value);
    cache.set(key, result);
  }
  return result;
}

export function meridiem(afternoon: boolean, identifier: string): string {
  const hour = afternoon ? AFTERNOON_HOUR : MORNING_HOUR;
  return part(
    languageTag(identifier),
    { hour: "numeric", hour12: true },
    new Date(Date.UTC(NAME_YEAR, 0, 1, hour)),
    "dayPeriod",
  );
}

export interface WeekInfo {
  /** 1 is Sunday, as NSCalendar numbers weekdays. */
  firstWeekday: number;
  minimumDays: number;
}
const DEFAULT_WEEK: WeekInfo = { firstWeekday: 1, minimumDays: 1 };
/** Intl numbers Monday 1 through Sunday 7. */
const INTL_SUNDAY = 7;

/** Regions whose first week must hold four days; Intl no longer reports minimalDays. */
const FOUR_DAY_REGIONS = new Set(
  "AD AT AX BE BG CH CZ DE DK EE ES FI FO FR GB GG GI GR HU IE IM IS IT JE LI LT LU MC NL NO PL RU SE SJ SK SM VA".split(
    " ",
  ),
);
const FOUR_DAYS = 4;

export function weekInfo(identifier: string): WeekInfo {
  try {
    const locale = new Intl.Locale(languageTag(identifier));
    const getter: unknown = Reflect.get(locale, "getWeekInfo");
    const info: unknown =
      typeof getter === "function"
        ? Reflect.apply(getter, locale, [])
        : Reflect.get(locale, "weekInfo");
    const first: unknown =
      info && typeof info === "object" ? Reflect.get(info, "firstDay") : undefined;
    const minimal: unknown =
      info && typeof info === "object" ? Reflect.get(info, "minimalDays") : undefined;
    if (typeof first !== "number") return DEFAULT_WEEK;
    const region = locale.region ?? locale.maximize().region ?? "";
    return {
      firstWeekday: (first % INTL_SUNDAY) + 1,
      minimumDays:
        typeof minimal === "number" ? minimal : FOUR_DAY_REGIONS.has(region) ? FOUR_DAYS : 1,
    };
  } catch {
    return DEFAULT_WEEK;
  }
}
