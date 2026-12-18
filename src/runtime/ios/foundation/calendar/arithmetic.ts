import { composeGregorian } from "./composition";
import {
  CalendarUnit,
  DAYS_PER_WEEK,
  HOURS_PER_DAY,
  MINUTES_PER_HOUR,
  MONTHS_PER_QUARTER,
  MONTHS_PER_YEAR,
  NANOSECONDS_PER_SECOND,
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  daysInMonth,
  mod,
  wallAt,
} from "./gregorian";
import type { CalendarRules, DateComponent, Wall } from "./gregorian";
import type { TimeZone } from "./zone";

export const WRAP_COMPONENTS = 1;
const TOLERANCE_SECONDS = 1e-6;
const DAYS_PER_YEAR = 365.2425;
/** Largest units first; a difference consumes each requested unit before the next. */
const DIFFERENCE_ORDER: readonly DateComponent[] = [
  "year",
  "quarter",
  "month",
  "weekOfYear",
  "weekOfMonth",
  "week",
  "day",
  "weekday",
  "hour",
  "minute",
  "second",
  "nanosecond",
];
const ELAPSED_SECONDS: Partial<Record<DateComponent, number>> = {
  hour: SECONDS_PER_HOUR,
  minute: SECONDS_PER_MINUTE,
  second: 1,
  nanosecond: 1 / NANOSECONDS_PER_SECOND,
};
const WEEK_SECONDS = DAYS_PER_WEEK * SECONDS_PER_DAY;
const APPROXIMATE_SECONDS: Partial<Record<DateComponent, number>> = {
  year: DAYS_PER_YEAR * SECONDS_PER_DAY,
  quarter: (DAYS_PER_YEAR / MONTHS_PER_YEAR) * MONTHS_PER_QUARTER * SECONDS_PER_DAY,
  month: (DAYS_PER_YEAR / MONTHS_PER_YEAR) * SECONDS_PER_DAY,
  week: WEEK_SECONDS,
  weekOfMonth: WEEK_SECONDS,
  weekOfYear: WEEK_SECONDS,
  day: SECONDS_PER_DAY,
  weekday: SECONDS_PER_DAY,
};

/** The instant for wall-clock fields, or undefined where composition is unsupported. */
export function instantFor(
  zone: TimeZone,
  fields: Pick<Wall, "year" | "month" | "day" | "hour" | "minute" | "second">,
): number | undefined {
  try {
    return composeGregorian(
      new Map<DateComponent, number>([
        ["year", fields.year],
        ["month", fields.month],
        ["day", fields.day],
        ["hour", fields.hour],
        ["minute", fields.minute],
        ["second", fields.second],
      ]),
      zone,
    );
  } catch {
    return undefined;
  }
}

function deltaOf(values: ReadonlyMap<DateComponent, number>, key: DateComponent): number {
  return values.get(key) ?? 0;
}

/** Foundation's dateByAddingComponents:toDate:options:; undefined means nil. */
export function addComponents(
  seconds: number,
  rules: CalendarRules,
  values: ReadonlyMap<DateComponent, number>,
  wrap: boolean,
): number | undefined {
  const wall = wallAt(seconds, rules.zone);
  const weeks =
    deltaOf(values, "week") + deltaOf(values, "weekOfYear") + deltaOf(values, "weekOfMonth");
  const days = deltaOf(values, "day") + deltaOf(values, "weekday") + weeks * DAYS_PER_WEEK;
  const years = deltaOf(values, "year") + deltaOf(values, "yearForWeekOfYear");
  const months = deltaOf(values, "month") + deltaOf(values, "quarter") * MONTHS_PER_QUARTER;
  const elapsed =
    deltaOf(values, "hour") * SECONDS_PER_HOUR +
    deltaOf(values, "minute") * SECONDS_PER_MINUTE +
    deltaOf(values, "second") +
    deltaOf(values, "nanosecond") / NANOSECONDS_PER_SECOND;
  const target = wrap
    ? wrapped(wall, values, { years, months, days })
    : shifted(wall, { years, months, days });
  const fields = { hour: wall.hour, minute: wall.minute, second: wall.second, ...target };
  const base = instantFor(rules.zone, fields);
  if (base === undefined) return undefined;
  return (
    base + wall.fraction + (wrap ? deltaOf(values, "nanosecond") / NANOSECONDS_PER_SECOND : elapsed)
  );
}

interface Shift {
  years: number;
  months: number;
  days: number;
}
function shifted(wall: Wall, shift: Shift): Pick<Wall, "year" | "month" | "day"> {
  const total =
    wall.year * MONTHS_PER_YEAR + wall.month - 1 + shift.years * MONTHS_PER_YEAR + shift.months;
  const year = Math.floor(total / MONTHS_PER_YEAR);
  const month = mod(total, MONTHS_PER_YEAR) + 1;
  return { year, month, day: Math.min(wall.day, daysInMonth(year, month)) + shift.days };
}
/** NSWrapCalendarComponents: each field rolls over inside its own range without carrying. */
function wrapped(
  wall: Wall,
  values: ReadonlyMap<DateComponent, number>,
  shift: Shift,
): Pick<Wall, "year" | "month" | "day" | "hour" | "minute" | "second"> {
  const month = mod(wall.month - 1 + shift.months, MONTHS_PER_YEAR) + 1;
  const year = wall.year + shift.years;
  const length = daysInMonth(year, month);
  return {
    year,
    month,
    day: mod(Math.min(wall.day, length) - 1 + shift.days, length) + 1,
    hour: mod(wall.hour + deltaOf(values, "hour"), HOURS_PER_DAY),
    minute: mod(wall.minute + deltaOf(values, "minute"), MINUTES_PER_HOUR),
    second: mod(wall.second + deltaOf(values, "second"), SECONDS_PER_MINUTE),
  };
}

function singleUnit(unit: DateComponent, count: number): Map<DateComponent, number> {
  return new Map([[unit, count]]);
}

/** The largest count of `unit` that can be added to `from` without passing `to`. */
function wholeUnits(from: number, to: number, rules: CalendarRules, unit: DateComponent): number {
  const exact = ELAPSED_SECONDS[unit];
  if (exact !== undefined) return Math.floor((to - from + TOLERANCE_SECONDS) / exact);
  const approximate = APPROXIMATE_SECONDS[unit] ?? SECONDS_PER_DAY;
  const reaches = (count: number): boolean => {
    const end = addComponents(from, rules, singleUnit(unit, count), false);
    return end !== undefined && end <= to + TOLERANCE_SECONDS;
  };
  let count = Math.max(Math.floor((to - from) / approximate), 0);
  while (reaches(count + 1)) count++;
  while (count > 0 && !reaches(count)) count--;
  return count;
}

/** NSCalendar components:fromDate:toDate:options: for the requested unit mask. */
export function difference(
  from: number,
  to: number,
  rules: CalendarRules,
  mask: number,
): Map<DateComponent, number> {
  const sign = to >= from ? 1 : -1;
  const [start, end] = sign > 0 ? [from, to] : [to, from];
  const result = new Map<DateComponent, number>();
  let cursor = start;
  for (const unit of DIFFERENCE_ORDER) {
    if (!(mask & CalendarUnit[unit])) continue;
    const count = wholeUnits(cursor, end, rules, unit);
    const moved = addComponents(cursor, rules, singleUnit(unit, count), false);
    if (moved !== undefined) cursor = moved;
    result.set(unit, (sign * count) | 0);
  }
  return result;
}
