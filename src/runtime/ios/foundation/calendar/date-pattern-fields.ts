import type { FormatContext } from "./date-pattern-format";
import { Width, meridiemName, selectorFor, symbolNames } from "./date-pattern-tokens";
import { ABBREVIATIONS } from "./zone";

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOUR_GROUP = 2;
const MINUTE_GROUP = 3;
const NAME_COUNTS = { month: 12, weekday: 7, quarter: 4 } as const;
const NAME_KINDS: Readonly<Record<string, keyof typeof NAME_COUNTS>> = {
  M: "month",
  L: "month",
  E: "weekday",
  e: "weekday",
  c: "weekday",
  Q: "quarter",
  q: "quarter",
};
const LAST_HOUR = 23;
const CENTURY = 100;
const TWO_DIGITS = 2;
const NUMERIC_LIMIT: Readonly<Record<string, number>> = {
  M: 2,
  L: 2,
  d: 2,
  H: 2,
  h: 2,
  K: 2,
  k: 2,
  m: 2,
  s: 2,
  D: 3,
};
const NUMERIC = "yYMLdDHhKkmsSQqwWec";
const MAX_DIGITS = 9;
const DECIMAL = 10;
const NAMED_WIDTH = Width.Short;
const OFFSET = /^(?:GMT|UTC)?(?:([+-])(\d{1,2})(?::?(\d{2}))?|Z)?/iu;

export interface ParseOptions {
  readonly lenient: boolean;
  /** First year of the century window that two-digit years resolve into. */
  readonly twoDigitStart: number;
  /** The date that supplies the fields a pattern leaves out. */
  readonly base: number;
}
export interface Parsed {
  readonly unix: number;
  readonly consumed: number;
}
export interface Fields {
  year?: number;
  month?: number;
  day?: number;
  dayOfYear?: number;
  hour?: number;
  clock12?: boolean;
  clock24?: boolean;
  minute?: number;
  second?: number;
  fraction: number;
  pm?: boolean;
  bc?: boolean;
  offset?: number;
}
export interface Cursor {
  readonly text: string;
  at: number;
}

function readDigits(cursor: Cursor, exact: number | undefined, limit: number): string | undefined {
  const match = /^\d+/u.exec(cursor.text.slice(cursor.at));
  if (!match) return undefined;
  const digits = match[0].slice(0, exact ?? limit);
  if (exact !== undefined && digits.length < exact) return undefined;
  cursor.at += digits.length;
  return digits;
}

/** The index of the longest name that starts at the cursor, ignoring case. */
function readName(cursor: Cursor, names: readonly string[]): number | undefined {
  const rest = cursor.text.slice(cursor.at).toLowerCase();
  let best: number | undefined;
  names.forEach((name, index) => {
    const lower = name.toLowerCase();
    if (
      lower &&
      rest.startsWith(lower) &&
      (best === undefined || lower.length > (names[best]?.length ?? 0))
    )
      best = index;
  });
  if (best !== undefined) cursor.at += names[best]?.length ?? 0;
  return best;
}

function readOffset(cursor: Cursor): number | undefined {
  const rest = cursor.text.slice(cursor.at);
  const abbreviation = /^[A-Za-z]{2,5}/u.exec(rest)?.[0].toUpperCase();
  if (abbreviation && abbreviation in ABBREVIATIONS && !/^(?:GMT|UTC)$/u.test(abbreviation)) {
    cursor.at += abbreviation.length;
    return undefined;
  }
  const match = OFFSET.exec(rest);
  if (!match?.[0]) return undefined;
  cursor.at += match[0].length;
  if (!match[1]) return 0;
  const minutes = Number(match[HOUR_GROUP]) * MINUTES_PER_HOUR + Number(match[MINUTE_GROUP] ?? 0);
  return (match[1] === "-" ? -1 : 1) * minutes * SECONDS_PER_MINUTE;
}

export const isNumeric = (token: string): boolean =>
  NUMERIC.includes(token[0] ?? "") &&
  !(token.length >= NAMED_WIDTH && token[0] !== undefined && token[0] in NAME_KINDS);

function readNamed(cursor: Cursor, token: string, context: FormatContext): number | undefined {
  const head = token[0] ?? "";
  const kind = NAME_KINDS[head];
  if (!kind) return undefined;
  const widths = [Width.Long, Width.Short, Width.Narrow];
  const names = widths.flatMap((width) =>
    [false, true].flatMap((alone) => [
      ...symbolNames(context.symbols, selectorFor(kind, width, alone)),
    ]),
  );
  const index = readName(cursor, names);
  return index === undefined ? undefined : (index % NAME_COUNTS[kind]) + 1;
}

function assignNumber(token: string, digits: string, fields: Fields, options: ParseOptions): void {
  const head = token[0] ?? "";
  const value = Number(digits);
  switch (head) {
    case "y":
      fields.year =
        digits.length === TWO_DIGITS && token.length <= TWO_DIGITS
          ? resolveTwoDigit(value, options.twoDigitStart)
          : value;
      break;
    case "Y":
      fields.year = value;
      break;
    case "M":
    case "L":
      fields.month = value;
      break;
    case "d":
      fields.day = value;
      break;
    case "D":
      fields.dayOfYear = value;
      break;
    case "H":
      fields.hour = value;
      break;
    case "k":
      fields.hour = value % (LAST_HOUR + 1);
      break;
    case "h":
    case "K":
      fields.hour = value;
      fields.clock12 = true;
      break;
    case "m":
      fields.minute = value;
      break;
    case "s":
      fields.second = value;
      break;
    case "S":
      fields.fraction = value / DECIMAL ** digits.length;
      break;
    default:
  }
}

function readSpecial(
  token: string,
  cursor: Cursor,
  fields: Fields,
  context: FormatContext,
): boolean {
  const head = token[0] ?? "";
  if (head === "a") {
    const names = [meridiemName(context.symbols, false), meridiemName(context.symbols, true)];
    const index = readName(cursor, names);
    fields.pm = index === 1;
    return index !== undefined;
  }
  if (head === "G") {
    const era = readName(cursor, [
      ...symbolNames(context.symbols, "eraSymbols"),
      ...symbolNames(context.symbols, "longEraSymbols"),
    ]);
    fields.bc = era !== undefined && era % TWO_DIGITS === 0;
    return era !== undefined;
  }
  const offset = readOffset(cursor);
  if (offset !== undefined) fields.offset = offset;
  return true;
}

/** Reads one pattern letter at the cursor into fields; false when the text does not fit. */
export function readField(
  token: string,
  cursor: Cursor,
  fields: Fields,
  context: FormatContext,
  nextNumeric: boolean,
  options: ParseOptions,
): boolean {
  const head = token[0] ?? "";
  if ("aGzZOvV".includes(head)) return readSpecial(token, cursor, fields, context);
  if (!isNumeric(token)) {
    const value = readNamed(cursor, token, context);
    if (value !== undefined && (head === "M" || head === "L")) fields.month = value;
    return value !== undefined;
  }
  const digits = readDigits(
    cursor,
    nextNumeric ? token.length : undefined,
    NUMERIC_LIMIT[head] ?? MAX_DIGITS,
  );
  if (digits === undefined) return false;
  assignNumber(token, digits, fields, options);
  return true;
}

function resolveTwoDigit(value: number, start: number): number {
  const century = Math.floor(start / CENTURY) * CENTURY;
  const year = century + value;
  return year < start ? year + CENTURY : year;
}
