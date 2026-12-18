import { MILLISECONDS_PER_SECOND, offsetForZone } from "./zone";
import type { TimeZone } from "./zone";

export const COMPONENT_UNDEFINED = 0x7fffffff;
/** NSCalendarUnit bits for the fields an NSDateComponents carries. */
export const CalendarUnit = {
  era: 2,
  year: 4,
  month: 8,
  day: 16,
  hour: 32,
  minute: 64,
  second: 128,
  week: 256,
  weekday: 512,
  weekdayOrdinal: 1024,
  quarter: 2048,
  weekOfMonth: 4096,
  weekOfYear: 8192,
  yearForWeekOfYear: 16384,
  nanosecond: 32768,
} as const;
export const CalendarFlag = { Calendar: 1048576, TimeZone: 2097152 } as const;
export type DateComponent = keyof typeof CalendarUnit;
export interface CalendarRules {
  zone: TimeZone;
  /** 1 is Sunday. */
  firstWeekday: number;
  minimumDays: number;
}
export const DAYS_PER_WEEK = 7;
export const MONTHS_PER_YEAR = 12;
export const MONTHS_PER_QUARTER = 3;
export const SECONDS_PER_MINUTE = 60;
export const MINUTES_PER_HOUR = 60;
export const HOURS_PER_DAY = 24;
export const SECONDS_PER_HOUR = SECONDS_PER_MINUTE * MINUTES_PER_HOUR;
export const SECONDS_PER_DAY = SECONDS_PER_HOUR * HOURS_PER_DAY;
export const NANOSECONDS_PER_SECOND = 1_000_000_000;
const MS_PER_DAY = SECONDS_PER_DAY * MILLISECONDS_PER_SECOND;
/** 1970-01-01 was a Thursday, which is weekday 5 when Sunday is 1. */
const EPOCH_WEEKDAY = 5;
const FIELDS = Object.keys(CalendarUnit).map(componentField);

/** A moment as the wall clock of a zone shows it; the year is astronomical. */
export interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  fraction: number;
  /** Days since 1970-01-01 on the wall calendar. */
  dayNumber: number;
}

export const mod = (value: number, divisor: number): number =>
  ((value % divisor) + divisor) % divisor;

export function dayNumber(year: number, month: number, day: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getTime() / MS_PER_DAY;
}
export const weekdayOf = (days: number): number => mod(days + EPOCH_WEEKDAY - 1, DAYS_PER_WEEK) + 1;
export const daysInMonth = (year: number, month: number): number =>
  dayNumber(year, month + 1, 1) - dayNumber(year, month, 1);

export function wallAt(seconds: number, zone: TimeZone): Wall {
  const local = seconds + offsetForZone(zone, seconds);
  const date = new Date(local * MILLISECONDS_PER_SECOND);
  if (!Number.isFinite(date.getTime()))
    throw new RangeError("NSCalendar date outside supported range.");
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
    fraction: seconds - Math.floor(seconds),
    dayNumber: Math.floor(date.getTime() / MS_PER_DAY),
  };
}

/** Day on which week 1 of the year starts under the calendar's week rules. */
export function firstWeekStart(year: number, rules: CalendarRules): number {
  const january = dayNumber(year, 1, 1);
  const lead = mod(weekdayOf(january) - rules.firstWeekday, DAYS_PER_WEEK);
  return DAYS_PER_WEEK - lead >= rules.minimumDays
    ? january - lead
    : january - lead + DAYS_PER_WEEK;
}
export const weekStart = (days: number, rules: CalendarRules): number =>
  days - mod(weekdayOf(days) - rules.firstWeekday, DAYS_PER_WEEK);

function weekYear(wall: Wall, rules: CalendarRules): { year: number; week: number } {
  for (const year of [wall.year + 1, wall.year, wall.year - 1]) {
    const start = firstWeekStart(year, rules);
    if (start <= wall.dayNumber)
      return { year, week: Math.floor((wall.dayNumber - start) / DAYS_PER_WEEK) + 1 };
  }
  return { year: wall.year, week: 1 };
}
function weekOfMonth(wall: Wall, rules: CalendarRules): number {
  const first = dayNumber(wall.year, wall.month, 1);
  const lead = mod(weekdayOf(first) - rules.firstWeekday, DAYS_PER_WEEK);
  const start =
    DAYS_PER_WEEK - lead >= rules.minimumDays ? first - lead : first - lead + DAYS_PER_WEEK;
  return Math.floor((wall.dayNumber - start) / DAYS_PER_WEEK) + 1;
}

export function gregorianComponents(
  seconds: number,
  rules: CalendarRules,
  mask: number,
): Map<DateComponent, number> {
  const wall = wallAt(seconds, rules.zone);
  const weeks = weekYear(wall, rules);
  const values: Record<DateComponent, number> = {
    era: wall.year > 0 ? 1 : 0,
    year: wall.year > 0 ? wall.year : 1 - wall.year,
    month: wall.month,
    day: wall.day,
    hour: wall.hour,
    minute: wall.minute,
    second: wall.second,
    week: weeks.week,
    weekday: weekdayOf(wall.dayNumber),
    weekdayOrdinal: Math.floor((wall.day - 1) / DAYS_PER_WEEK) + 1,
    quarter: Math.floor((wall.month - 1) / MONTHS_PER_QUARTER) + 1,
    weekOfMonth: weekOfMonth(wall, rules),
    weekOfYear: weeks.week,
    yearForWeekOfYear: weeks.year,
    nanosecond: Math.min(
      Math.round(wall.fraction * NANOSECONDS_PER_SECOND),
      NANOSECONDS_PER_SECOND - 1,
    ),
  };
  const components = new Map<DateComponent, number>();
  for (const field of FIELDS) if (mask & CalendarUnit[field]) components.set(field, values[field]);
  return components;
}

/** The component a single NSCalendarUnit bit names; undefined for a combination or an unknown bit. */
export function unitComponent(unit: number): DateComponent | undefined {
  return FIELDS.find((field) => CalendarUnit[field] === unit);
}

export function componentField(key: string): DateComponent {
  switch (key) {
    case "era":
    case "year":
    case "month":
    case "day":
    case "hour":
    case "minute":
    case "second":
    case "week":
    case "weekday":
    case "weekdayOrdinal":
    case "quarter":
    case "weekOfMonth":
    case "weekOfYear":
    case "yearForWeekOfYear":
    case "nanosecond":
      return key;
    default:
      throw new Error("Unknown NSCalendar date component.");
  }
}
