import {
  HOURS_PER_DAY,
  MINUTES_PER_HOUR,
  MONTHS_PER_YEAR,
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  daysInMonth,
  dayNumber,
  wallAt,
} from "../../foundation/calendar/gregorian";
import { offsetForZone, type TimeZone } from "../../foundation/calendar/zone";

export const Mode = { Time: 0, Date: 1, DateAndTime: 2, CountDown: 3 } as const;
export type ColumnKind =
  | "month"
  | "day"
  | "year"
  | "date"
  | "hour"
  | "minute"
  | "period"
  | "hours"
  | "minutes";
export interface Column {
  kind: ColumnKind;
  rows: number;
  width: number;
  title(row: number): string;
}
export interface PickerConfig {
  mode: number;
  zone: TimeZone;
  locale: string;
  interval: number;
  /** The day number (days since 1970) that row zero of the date column shows. */
  firstDay: number;
  today: number;
}
export const DATE_SPAN_DAYS = 36500;
export const MAX_YEAR = 9999;
const MS_PER_SECOND = 1000;
const NOON = 12;
const MONTH_SAMPLE_DAY = 15;
const Width = {
  Month: 150,
  Day: 60,
  Year: 90,
  Date: 150,
  Hour: 70,
  Minute: 70,
  Period: 70,
  Span: 120,
} as const;
const PAD = 2;
const SAMPLE_YEAR = 2001;

const utcFormat = (locale: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });

export const usesTwelveHours = (locale: string): boolean =>
  new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12 === true;

function period(locale: string, pm: boolean): string {
  const parts = utcFormat(locale, { hour: "numeric", hour12: true }).formatToParts(
    new Date(Date.UTC(SAMPLE_YEAR, 0, 1, pm ? NOON : 0)),
  );
  return parts.find((part) => part.type === "dayPeriod")?.value ?? (pm ? "PM" : "AM");
}
function dateOrder(locale: string): ColumnKind[] {
  const order: ColumnKind[] = [];
  for (const part of utcFormat(locale, {
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(new Date(0)))
    if (part.type === "month" || part.type === "day" || part.type === "year") order.push(part.type);
  return order;
}
const pad = (value: number): string => String(value).padStart(PAD, "0");

function column(kind: ColumnKind, config: PickerConfig): Column {
  const { locale } = config;
  switch (kind) {
    case "month":
      return {
        kind,
        rows: MONTHS_PER_YEAR,
        width: Width.Month,
        title: (row) =>
          utcFormat(locale, { month: "long" }).format(Date.UTC(SAMPLE_YEAR, row, MONTH_SAMPLE_DAY)),
      };
    case "day":
      return { kind, rows: 31, width: Width.Day, title: (row) => String(row + 1) };
    case "year":
      return { kind, rows: MAX_YEAR, width: Width.Year, title: (row) => String(row + 1) };
    case "date":
      return {
        kind,
        rows: DATE_SPAN_DAYS + DATE_SPAN_DAYS + 1,
        width: Width.Date,
        title: (row) => {
          const days = config.firstDay + row;
          return days === config.today
            ? "Today"
            : utcFormat(locale, { weekday: "short", month: "short", day: "numeric" }).format(
                days * SECONDS_PER_DAY * MS_PER_SECOND,
              );
        },
      };
    case "hour":
      return usesTwelveHours(locale)
        ? { kind, rows: NOON, width: Width.Hour, title: (row) => String(row + 1) }
        : { kind, rows: HOURS_PER_DAY, width: Width.Hour, title: String };
    case "minute":
      return {
        kind,
        rows: MINUTES_PER_HOUR / config.interval,
        width: Width.Minute,
        title: (row) => pad(row * config.interval),
      };
    case "period":
      return { kind, rows: PAD, width: Width.Period, title: (row) => period(locale, row === 1) };
    case "hours":
      return {
        kind,
        rows: HOURS_PER_DAY,
        width: Width.Span,
        title: (row) => `${row} ${row === 1 ? "hour" : "hours"}`,
      };
    case "minutes":
      return {
        kind,
        rows: MINUTES_PER_HOUR / config.interval,
        width: Width.Span,
        title: (row) => `${row * config.interval} min`,
      };
  }
}

export function kindsFor(config: PickerConfig): ColumnKind[] {
  const clock: ColumnKind[] = usesTwelveHours(config.locale)
    ? ["hour", "minute", "period"]
    : ["hour", "minute"];
  switch (config.mode) {
    case Mode.Time:
      return clock;
    case Mode.Date:
      return dateOrder(config.locale);
    case Mode.CountDown:
      return ["hours", "minutes"];
    default:
      return ["date", ...clock];
  }
}
export const columnsFor = (config: PickerConfig): Column[] =>
  kindsFor(config).map((kind) => column(kind, config));

/** The wall-clock moment in a zone as an instant, in seconds since 1970. */
export function instantAt(
  zone: TimeZone,
  fields: { year: number; month: number; day: number; hour: number; minute: number },
): number {
  const utc =
    dayNumber(fields.year, fields.month, fields.day) * SECONDS_PER_DAY +
    fields.hour * SECONDS_PER_HOUR +
    fields.minute * SECONDS_PER_MINUTE;
  return utc - offsetForZone(zone, utc - offsetForZone(zone, utc));
}

/** The row each column shows for a value: an instant, or a duration in countdown mode. */
export function rowsFor(config: PickerConfig, value: number, columns: readonly Column[]): number[] {
  if (config.mode === Mode.CountDown)
    return columns.map((item) =>
      item.kind === "hours"
        ? Math.floor(value / SECONDS_PER_HOUR)
        : Math.floor((value % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE / config.interval),
    );
  const wall = wallAt(value, config.zone),
    twelve = usesTwelveHours(config.locale);
  return columns.map((item) => {
    switch (item.kind) {
      case "month":
        return wall.month - 1;
      case "day":
        return wall.day - 1;
      case "year":
        return wall.year - 1;
      case "date":
        return wall.dayNumber - config.firstDay;
      case "hour":
        return twelve ? (wall.hour % NOON || NOON) - 1 : wall.hour;
      case "minute":
        return Math.round(wall.minute / config.interval);
      case "period":
        return wall.hour >= NOON ? 1 : 0;
      default:
        return 0;
    }
  });
}

/** The value after one column moved to a row. */
export function applyRow(
  config: PickerConfig,
  value: number,
  kind: ColumnKind,
  row: number,
): number {
  if (config.mode === Mode.CountDown) {
    const hours = Math.floor(value / SECONDS_PER_HOUR),
      minutes = Math.floor((value % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
    return kind === "hours"
      ? row * SECONDS_PER_HOUR + minutes * SECONDS_PER_MINUTE
      : hours * SECONDS_PER_HOUR + row * config.interval * SECONDS_PER_MINUTE;
  }
  const wall = { ...wallAt(value, config.zone) },
    twelve = usesTwelveHours(config.locale),
    afternoon = wall.hour >= NOON;
  switch (kind) {
    case "month":
      wall.month = row + 1;
      break;
    case "day":
      wall.day = row + 1;
      break;
    case "year":
      wall.year = row + 1;
      break;
    case "date": {
      const moved = new Date((config.firstDay + row) * SECONDS_PER_DAY * MS_PER_SECOND);
      Object.assign(wall, {
        year: moved.getUTCFullYear(),
        month: moved.getUTCMonth() + 1,
        day: moved.getUTCDate(),
      });
      break;
    }
    case "hour":
      wall.hour = twelve ? ((row + 1) % NOON) + (afternoon ? NOON : 0) : row;
      break;
    case "minute":
      wall.minute = row * config.interval;
      break;
    case "period":
      wall.hour = (wall.hour % NOON) + (row === 1 ? NOON : 0);
      break;
    default:
      break;
  }
  wall.day = Math.min(wall.day, daysInMonth(wall.year, wall.month));
  return instantAt(config.zone, wall);
}

/** Rounds to the minute interval and keeps the value within the limits. */
export function normalize(
  config: PickerConfig,
  value: number,
  limits: { minimum?: number | undefined; maximum?: number | undefined },
): number {
  if (config.mode === Mode.CountDown) {
    const step = config.interval * SECONDS_PER_MINUTE,
      maximum = HOURS_PER_DAY * SECONDS_PER_HOUR - step;
    return Math.max(0, Math.min(maximum, Math.round(value / step) * step));
  }
  const step = config.interval * SECONDS_PER_MINUTE;
  let result = Math.round(value / step) * step;
  if (limits.maximum !== undefined) result = Math.min(result, limits.maximum);
  if (limits.minimum !== undefined) result = Math.max(result, limits.minimum);
  return result;
}
