import { instantFor } from "./arithmetic";
import {
  DAYS_PER_WEEK,
  HOURS_PER_DAY,
  MINUTES_PER_HOUR,
  MONTHS_PER_QUARTER,
  MONTHS_PER_YEAR,
  NANOSECONDS_PER_SECOND,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  firstWeekStart,
  wallAt,
  weekStart,
} from "./gregorian";
import type { CalendarRules, DateComponent, Wall } from "./gregorian";
import { offsetForZone } from "./zone";

export interface Span {
  start: number;
  end: number;
}
export interface UnitRange {
  location: number;
  length: number;
}
/** Calendar units from the shortest to the longest the range queries understand. */
const Scale = {
  Second: 0,
  Minute: 1,
  Hour: 2,
  Day: 3,
  Week: 4,
  Month: 5,
  Quarter: 6,
  Year: 7,
} as const;
const SCALES: Partial<Record<DateComponent, number>> = {
  second: Scale.Second,
  minute: Scale.Minute,
  hour: Scale.Hour,
  day: Scale.Day,
  weekday: Scale.Day,
  week: Scale.Week,
  weekOfMonth: Scale.Week,
  weekOfYear: Scale.Week,
  month: Scale.Month,
  quarter: Scale.Quarter,
  year: Scale.Year,
};
const SIZES = [1, SECONDS_PER_MINUTE, SECONDS_PER_HOUR] as const;
const DAYS_PER_YEAR_RANGE = { minimum: 28, maximum: 31 } as const;
const ProbeLength = {
  weeksMinimum: 52,
  weeksMaximum: 53,
  monthWeeksMinimum: 4,
  monthWeeksMaximum: 6,
  ordinalMaximum: 5,
} as const;

const localSeconds = (seconds: number, rules: CalendarRules): number =>
  seconds + offsetForZone(rules.zone, seconds);

function atDay(rules: CalendarRules, wall: Wall, days: number): number | undefined {
  return instantFor(rules.zone, {
    year: wall.year,
    month: wall.month,
    day: wall.day + days - wall.dayNumber,
    hour: 0,
    minute: 0,
    second: 0,
  });
}
function atMonth(rules: CalendarRules, year: number, month: number): number | undefined {
  return instantFor(rules.zone, { year, month, day: 1, hour: 0, minute: 0, second: 0 });
}

/** The interval of `unit` that contains the date, as rangeOfUnit:startDate:interval:forDate:. */
export function unitSpan(
  seconds: number,
  rules: CalendarRules,
  unit: DateComponent,
): Span | undefined {
  const scale = SCALES[unit];
  if (scale === undefined) return undefined;
  const wall = wallAt(seconds, rules.zone);
  const whole = Math.floor(seconds);
  switch (scale) {
    case Scale.Second:
      return { start: whole, end: whole + 1 };
    case Scale.Minute: {
      const start = whole - wall.second;
      return { start, end: start + SECONDS_PER_MINUTE };
    }
    case Scale.Hour: {
      const start = whole - wall.minute * SECONDS_PER_MINUTE - wall.second;
      return { start, end: start + SECONDS_PER_HOUR };
    }
    case Scale.Day:
      return between(atDay(rules, wall, wall.dayNumber), atDay(rules, wall, wall.dayNumber + 1));
    case Scale.Week: {
      const first = weekStart(wall.dayNumber, rules);
      return between(atDay(rules, wall, first), atDay(rules, wall, first + DAYS_PER_WEEK));
    }
    case Scale.Month:
      return months(rules, wall.year, wall.month - 1, 1);
    case Scale.Quarter:
      return months(
        rules,
        wall.year,
        Math.floor((wall.month - 1) / MONTHS_PER_QUARTER) * MONTHS_PER_QUARTER,
        MONTHS_PER_QUARTER,
      );
    default:
      return months(rules, wall.year, 0, MONTHS_PER_YEAR);
  }
}
const between = (start: number | undefined, end: number | undefined): Span | undefined =>
  start === undefined || end === undefined ? undefined : { start, end };
function months(
  rules: CalendarRules,
  year: number,
  first: number,
  count: number,
): Span | undefined {
  return between(atMonth(rules, year, first + 1), atMonth(rules, year, first + 1 + count));
}

/** The 1-based position of the date's smaller unit inside the larger one; 0 when unsupported. */
export function ordinality(
  seconds: number,
  rules: CalendarRules,
  small: DateComponent,
  large: DateComponent,
): number {
  const smallScale = SCALES[small];
  const largeScale = SCALES[large];
  if (smallScale === undefined || largeScale === undefined || smallScale >= largeScale) return 0;
  const container = unitSpan(seconds, rules, large);
  const piece = unitSpan(seconds, rules, small);
  if (!container || !piece) return 0;
  const first = wallAt(container.start, rules.zone);
  const current = wallAt(piece.start, rules.zone);
  switch (smallScale) {
    case Scale.Day:
      return current.dayNumber - first.dayNumber + 1;
    case Scale.Week:
      return (
        Math.round((current.dayNumber - weekStart(first.dayNumber, rules)) / DAYS_PER_WEEK) + 1
      );
    case Scale.Month:
      return (current.year - first.year) * MONTHS_PER_YEAR + current.month - first.month + 1;
    case Scale.Quarter:
      return Math.floor((current.month - 1) / MONTHS_PER_QUARTER) + 1;
    default:
      return (
        Math.round(
          (localSeconds(piece.start, rules) - localSeconds(container.start, rules)) /
            (SIZES[smallScale] ?? 1),
        ) + 1
      );
  }
}

function weeksIn(rules: CalendarRules, span: Span, large: number, year: number): number {
  if (large === Scale.Year)
    return (firstWeekStart(year + 1, rules) - firstWeekStart(year, rules)) / DAYS_PER_WEEK;
  const first = wallAt(span.start, rules.zone).dayNumber;
  const last = wallAt(span.end, rules.zone).dayNumber - 1;
  return (weekStart(last, rules) - weekStart(first, rules)) / DAYS_PER_WEEK + 1;
}

/** The numbers the smaller unit takes inside the larger one, as rangeOfUnit:inUnit:forDate:. */
export function rangeIn(
  seconds: number,
  rules: CalendarRules,
  small: DateComponent,
  large: DateComponent,
): UnitRange | undefined {
  const smallScale = SCALES[small];
  const largeScale = SCALES[large];
  if (smallScale === undefined || largeScale === undefined || smallScale >= largeScale)
    return undefined;
  const span = unitSpan(seconds, rules, large);
  if (!span) return undefined;
  const first = wallAt(span.start, rules.zone);
  const last = wallAt(span.end, rules.zone);
  switch (smallScale) {
    case Scale.Day:
      return { location: 1, length: last.dayNumber - first.dayNumber };
    case Scale.Week:
      return { location: 1, length: weeksIn(rules, span, largeScale, first.year) };
    case Scale.Month:
      return {
        location: 1,
        length: largeScale === Scale.Quarter ? MONTHS_PER_QUARTER : MONTHS_PER_YEAR,
      };
    case Scale.Quarter:
      return { location: 1, length: MONTHS_PER_YEAR / MONTHS_PER_QUARTER };
    default:
      return {
        location: 0,
        length: Math.round(
          (localSeconds(span.end, rules) - localSeconds(span.start, rules)) /
            (SIZES[smallScale] ?? 1),
        ),
      };
  }
}

const ERA_COUNT = 2;
const fixed = (location: number, minimum: number, maximum = minimum) => ({
  location,
  minimum,
  maximum,
});
const QUARTERS = MONTHS_PER_YEAR / MONTHS_PER_QUARTER;
const FIXED: Partial<Record<DateComponent, ReturnType<typeof fixed>>> = {
  era: fixed(0, ERA_COUNT),
  month: fixed(1, MONTHS_PER_YEAR),
  day: fixed(1, DAYS_PER_YEAR_RANGE.minimum, DAYS_PER_YEAR_RANGE.maximum),
  hour: fixed(0, HOURS_PER_DAY),
  minute: fixed(0, MINUTES_PER_HOUR),
  second: fixed(0, SECONDS_PER_MINUTE),
  nanosecond: fixed(0, NANOSECONDS_PER_SECOND),
  weekday: fixed(1, DAYS_PER_WEEK),
  weekdayOrdinal: fixed(1, ProbeLength.monthWeeksMinimum, ProbeLength.ordinalMaximum),
  quarter: fixed(1, QUARTERS),
  week: fixed(1, ProbeLength.weeksMinimum, ProbeLength.weeksMaximum),
  weekOfYear: fixed(1, ProbeLength.weeksMinimum, ProbeLength.weeksMaximum),
  weekOfMonth: fixed(1, ProbeLength.monthWeeksMinimum, ProbeLength.monthWeeksMaximum),
};
/** The smallest or largest range a Gregorian unit can take; undefined for unbounded years. */
export function extremeRange(unit: DateComponent, largest: boolean): UnitRange | undefined {
  const entry = FIXED[unit];
  return entry
    ? { location: entry.location, length: largest ? entry.maximum : entry.minimum }
    : undefined;
}
