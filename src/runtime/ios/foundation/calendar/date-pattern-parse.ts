import {
  dayNumber,
  daysInMonth,
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  wallAt,
} from "./gregorian";
import type { FormatContext } from "./date-pattern-format";
import { isNumeric, readField } from "./date-pattern-fields";
import type { Cursor, Fields, ParseOptions, Parsed } from "./date-pattern-fields";
import { HOURS_PER_HALF_DAY, literalOf, patternTokens } from "./date-pattern-tokens";
import { offsetForZone } from "./zone";

const MONTHS = 12;
const LAST_HOUR = 23;
const LAST_MINUTE = 59;
const DEFAULT_YEAR = 1970;

function validate(fields: Fields, year: number): boolean {
  const { month = 1, day = 1, minute = 0, second = 0 } = fields;
  const hour = fields.hour ?? 0;
  const hourLimit = fields.clock12 ? HOURS_PER_HALF_DAY : LAST_HOUR;
  return (
    month >= 1 &&
    month <= MONTHS &&
    day >= 1 &&
    day <= daysInMonth(year, month) &&
    hour >= 0 &&
    hour <= hourLimit &&
    minute <= LAST_MINUTE &&
    second <= LAST_MINUTE
  );
}

function compose(
  fields: Fields,
  context: FormatContext,
  options: ParseOptions,
): number | undefined {
  const base = wallAt(options.base, context.zone);
  const rawYear = fields.year ?? DEFAULT_YEAR;
  const year = fields.bc ? 1 - rawYear : rawYear;
  const month = fields.month ?? (fields.dayOfYear === undefined ? base.month : 1);
  const day =
    fields.dayOfYear ??
    fields.day ??
    (fields.year === undefined && fields.month === undefined ? base.day : 1);
  if (!options.lenient && !validate({ ...fields, month, day: fields.dayOfYear ? 1 : day }, year))
    return undefined;
  const clock = fields.clock12
    ? ((fields.hour ?? 0) % HOURS_PER_HALF_DAY) + (fields.pm ? HOURS_PER_HALF_DAY : 0)
    : (fields.hour ?? 0);
  const local =
    dayNumber(year, month, day) * SECONDS_PER_DAY +
    clock * SECONDS_PER_HOUR +
    (fields.minute ?? 0) * SECONDS_PER_MINUTE +
    (fields.second ?? 0);
  if (fields.offset !== undefined) return local - fields.offset + fields.fraction;
  const guess = local - offsetForZone(context.zone, local);
  return local - offsetForZone(context.zone, guess) + fields.fraction;
}

/** Parses a prefix of `text` from `start` against a Unicode date pattern. */
export function parsePrefix(
  pattern: string,
  text: string,
  start: number,
  context: FormatContext,
  options: ParseOptions,
): Parsed | undefined {
  const tokens = patternTokens(pattern);
  const cursor: Cursor = { text, at: start };
  const fields: Fields = { fraction: 0 };
  for (const [index, token] of tokens.entries()) {
    const literal = literalOf(token);
    if (literal !== undefined) {
      if (options.lenient && /^\s+$/u.test(literal))
        cursor.at += /^\s*/u.exec(text.slice(cursor.at))?.[0].length ?? 0;
      else if (text.startsWith(literal, cursor.at)) cursor.at += literal.length;
      else return undefined;
      continue;
    }
    const upcoming = tokens[index + 1] ?? "";
    const nextNumeric = literalOf(upcoming) === undefined && isNumeric(upcoming);
    if (!readField(token, cursor, fields, context, nextNumeric, options)) return undefined;
  }
  const unix = compose(fields, context, options);
  return unix === undefined ? undefined : { unix, consumed: cursor.at - start };
}
