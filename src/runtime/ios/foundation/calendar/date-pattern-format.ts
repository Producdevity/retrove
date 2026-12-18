import { DAYS_PER_WEEK, HOURS_PER_DAY, gregorianComponents } from "./gregorian";
import type { CalendarRules } from "./gregorian";
import {
  HOURS_PER_HALF_DAY,
  Width,
  literalOf,
  meridiemName,
  patternTokens,
  selectorFor,
  symbolNames,
} from "./date-pattern-tokens";
import type { DateSymbols } from "./date-pattern-tokens";
import { languageTag, weekInfo } from "./symbols";
import { MILLISECONDS_PER_SECOND, offsetForZone, type TimeZone } from "./zone";

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const DECIMAL = 10;
const CENTURY = 100;
/** The NSCalendarUnit bits every pattern letter can need. */
const ALL_UNITS = 0xffff;
const GMT = "GMT";
const pad = (value: number, width: number): string => String(value).padStart(width, "0");

function offsetText(seconds: number, colon: boolean, prefix: string): string {
  const minutes = Math.round(Math.abs(seconds) / SECONDS_PER_MINUTE);
  const hours = pad(Math.floor(minutes / MINUTES_PER_HOUR), Width.Pair);
  const rest = pad(minutes % MINUTES_PER_HOUR, Width.Pair);
  return `${prefix}${seconds < 0 ? "-" : "+"}${hours}${colon ? ":" : ""}${rest}`;
}

/** The localized zone name Intl gives, or the zone's own name when it is a fixed offset. */
function zoneName(zone: TimeZone, unix: number, identifier: string, long: boolean): string {
  if (zone.offset !== undefined) return zone.name;
  return (
    new Intl.DateTimeFormat(languageTag(identifier), {
      timeZone: zone.name,
      timeZoneName: long ? "long" : "short",
    })
      .formatToParts(new Date(unix * MILLISECONDS_PER_SECOND))
      .find((part) => part.type === "timeZoneName")?.value ?? zone.name
  );
}

function zoneText(head: string, width: number, zone: TimeZone, unix: number, id: string): string {
  const offset = offsetForZone(zone, unix);
  if (head === "Z")
    return width === Width.Long
      ? offsetText(offset, true, GMT)
      : offsetText(offset, width === Width.Narrow, "");
  if (head === "O") return offset ? offsetText(offset, true, GMT) : GMT;
  return zoneName(zone, unix, id, width >= Width.Long);
}

export interface FormatContext {
  readonly symbols: DateSymbols;
  readonly zone: TimeZone;
}

function fieldText(token: string, unix: number, context: FormatContext): string {
  const head = token[0] ?? "",
    width = token.length;
  const rules: CalendarRules = { zone: context.zone, ...weekInfo(context.symbols.identifier) };
  const f = gregorianComponents(unix, rules, ALL_UNITS);
  const field = (name: Parameters<typeof f.get>[0]): number => f.get(name) ?? 0;
  const named = (kind: "month" | "weekday" | "quarter", index: number, alone: boolean): string =>
    symbolNames(context.symbols, selectorFor(kind, width, alone))[index - 1] ?? "";
  const hour = field("hour");
  switch (head) {
    case "G":
      return symbolNames(context.symbols, selectorFor("era", width, false))[field("era")] ?? "";
    case "y":
      return width === Width.Pair
        ? pad(field("year") % CENTURY, Width.Pair)
        : pad(field("year"), width);
    case "Y":
      return pad(field("yearForWeekOfYear"), width);
    case "Q":
    case "q":
      return width < Width.Short
        ? pad(field("quarter"), width)
        : named("quarter", field("quarter"), head === "q");
    case "M":
    case "L":
      return width < Width.Short
        ? pad(field("month"), width)
        : named("month", field("month"), head === "L");
    case "w":
      return pad(field("weekOfYear"), width);
    case "W":
      return String(field("weekOfMonth"));
    case "d":
      return pad(field("day"), width);
    case "E":
      return named("weekday", field("weekday"), false);
    case "e":
    case "c":
      return width < Width.Short
        ? pad(((field("weekday") - rules.firstWeekday + DAYS_PER_WEEK) % DAYS_PER_WEEK) + 1, width)
        : named("weekday", field("weekday"), head === "c");
    case "a":
      return meridiemName(context.symbols, hour >= HOURS_PER_HALF_DAY);
    case "h":
      return pad(hour % HOURS_PER_HALF_DAY || HOURS_PER_HALF_DAY, width);
    case "H":
      return pad(hour, width);
    case "K":
      return pad(hour % HOURS_PER_HALF_DAY, width);
    case "k":
      return pad(hour || HOURS_PER_DAY, width);
    case "m":
      return pad(field("minute"), width);
    case "s":
      return pad(field("second"), width);
    case "S":
      return pad(Math.floor((((unix % 1) + 1) % 1) * DECIMAL ** width), width);
    case "z":
    case "Z":
    case "O":
    case "v":
    case "V":
      return zoneText(head, width, context.zone, unix, context.symbols.identifier);
    default:
      return token;
  }
}

/** Formats a Unix time with a Unicode date pattern, as NSDateFormatter's dateFormat does. */
export function formatPattern(pattern: string, unix: number, context: FormatContext): string {
  return patternTokens(pattern)
    .map((token) => literalOf(token) ?? fieldText(token, unix, context))
    .join("");
}
