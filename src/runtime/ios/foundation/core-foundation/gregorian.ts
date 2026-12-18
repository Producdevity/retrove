/** Seconds from 1970-01-01 to the CFAbsoluteTime reference date, 2001-01-01. */
export const REFERENCE_UNIX_SECONDS = 978_307_200;
const SECONDS_PER_DAY = 86_400;
const MILLISECONDS = 1000;
const DAYS_PER_WEEK = 7;
const ISO_THURSDAY = 4;
const FIRST_YEAR = 1;
const LAST_YEAR = 9999;
const MONTHS = 12;
const LAST_DAY = 31;
const LAST_HOUR = 23;
const LAST_MINUTE = 59;
const MINUTE_SECONDS = 60;

export interface GregorianDate {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  seconds: number;
}
/** CFGregorianUnitFlags. */
export const UnitFlag = {
  Years: 1,
  Months: 2,
  Days: 4,
  Hours: 8,
  Minutes: 16,
  Seconds: 32,
} as const;

function utcDate(year: number, month: number, day: number, hour: number, minute: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, 0, 0);
  return date.getTime() / MILLISECONDS;
}

/** The calendar fields of an absolute time that already includes any time zone offset. */
export function toGregorian(local: number): GregorianDate {
  const whole = Math.floor(local);
  const date = new Date((whole + REFERENCE_UNIX_SECONDS) * MILLISECONDS);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    seconds: date.getUTCSeconds() + (local - whole),
  };
}

/** The absolute time of calendar fields read as local time, before the offset is removed. */
export function fromGregorian(date: GregorianDate): number {
  return (
    utcDate(date.year, date.month, date.day, date.hour, date.minute) +
    date.seconds -
    REFERENCE_UNIX_SECONDS
  );
}

/** 1 for Monday through 7 for Sunday. */
export function dayOfWeek(local: number): number {
  const { year, month, day } = toGregorian(local);
  const weekday = new Date(utcDate(year, month, day, 0, 0) * MILLISECONDS).getUTCDay();
  return ((weekday + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK) + 1;
}

export function dayOfYear(local: number): number {
  const { year, month, day } = toGregorian(local);
  return (
    Math.round((utcDate(year, month, day, 0, 0) - utcDate(year, 1, 1, 0, 0)) / SECONDS_PER_DAY) + 1
  );
}

/** The ISO 8601 week number: weeks start on Monday and week 1 holds the year's first Thursday. */
export function weekOfYear(local: number): number {
  const { year, month, day } = toGregorian(local);
  const thursday = day + ISO_THURSDAY - dayOfWeek(local);
  const shifted = toGregorian(utcDate(year, month, thursday, 0, 0) - REFERENCE_UNIX_SECONDS);
  return (
    Math.floor(
      (dayOfYear(fromGregorian({ ...shifted, hour: 0, minute: 0, seconds: 0 })) - 1) /
        DAYS_PER_WEEK,
    ) + 1
  );
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidGregorian(date: GregorianDate, flags: number): boolean {
  const checks: [number, boolean][] = [
    [UnitFlag.Years, date.year < FIRST_YEAR || date.year > LAST_YEAR],
    [UnitFlag.Months, date.month < 1 || date.month > MONTHS],
    [UnitFlag.Days, date.day < 1 || date.day > LAST_DAY],
    [UnitFlag.Hours, date.hour < 0 || date.hour > LAST_HOUR],
    [UnitFlag.Minutes, date.minute < 0 || date.minute > LAST_MINUTE],
    [UnitFlag.Seconds, date.seconds < 0 || date.seconds >= MINUTE_SECONDS],
  ];
  if (checks.some(([flag, bad]) => flags & flag && bad)) return false;
  const named = UnitFlag.Months | UnitFlag.Days;
  return (flags & named) !== named || date.day <= daysInMonth(date.year, date.month);
}
