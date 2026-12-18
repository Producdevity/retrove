import { expect, test } from "vite-plus/test";
import {
  Mode,
  applyRow,
  columnsFor,
  instantAt,
  normalize,
  rowsFor,
  type PickerConfig,
} from "./model";

const UTC = { name: "UTC", offset: 0 };
const NOON = Date.UTC(2013, 11, 18, 12, 30) / 1000;
function config(mode: number, extra: Partial<PickerConfig> = {}): PickerConfig {
  return {
    mode,
    zone: UTC,
    locale: "en-US",
    interval: 1,
    firstDay: Math.floor(NOON / 86400) - 36500,
    today: Math.floor(NOON / 86400),
    ...extra,
  };
}

test("date mode orders month, day and year by locale and titles the months", () => {
  expect(columnsFor(config(Mode.Date)).map((column) => column.kind)).toEqual([
    "month",
    "day",
    "year",
  ]);
  expect(columnsFor(config(Mode.Date, { locale: "de-DE" })).map((column) => column.kind)).toEqual([
    "day",
    "month",
    "year",
  ]);
  const [month] = columnsFor(config(Mode.Date));
  expect(month?.title(11)).toBe("December");
});

test("time mode shows twelve hours with a period where the locale uses them", () => {
  const columns = columnsFor(config(Mode.Time));
  expect(columns.map((column) => column.kind)).toEqual(["hour", "minute", "period"]);
  expect(rowsFor(config(Mode.Time), NOON, columns)).toEqual([11, 30, 1]);
  expect(columns[0]?.title(11)).toBe("12");
  expect(columnsFor(config(Mode.Time, { locale: "de-DE" })).map((column) => column.kind)).toEqual([
    "hour",
    "minute",
  ]);
});

test("moving one column changes only that field and clamps the day to the month", () => {
  const date = config(Mode.Date);
  expect(applyRow(date, NOON, "year", 2019)).toBe(Date.UTC(2020, 11, 18, 12, 30) / 1000);
  const january31 = Date.UTC(2013, 0, 31, 8, 0) / 1000;
  expect(applyRow(date, january31, "month", 1)).toBe(Date.UTC(2013, 1, 28, 8, 0) / 1000);
  const time = config(Mode.Time);
  expect(applyRow(time, NOON, "period", 0)).toBe(Date.UTC(2013, 11, 18, 0, 30) / 1000);
  expect(applyRow(time, NOON, "hour", 2)).toBe(Date.UTC(2013, 11, 18, 15, 30) / 1000);
});

test("date and time shows a day column that says Today", () => {
  const both = config(Mode.DateAndTime),
    columns = columnsFor(both),
    [first] = rowsFor(both, NOON, columns);
  expect(columns[0]?.title(first ?? 0)).toBe("Today");
  expect(columns[0]?.title((first ?? 0) + 1)).toBe("Thu, Dec 19");
  expect(applyRow(both, NOON, "date", (first ?? 0) + 1)).toBe(
    Date.UTC(2013, 11, 19, 12, 30) / 1000,
  );
});

test("countdown rows are hours and minutes of the duration", () => {
  const countdown = config(Mode.CountDown, { interval: 5 }),
    columns = columnsFor(countdown);
  expect(rowsFor(countdown, 3600 + 600, columns)).toEqual([1, 2]);
  expect(applyRow(countdown, 3600, "minutes", 3)).toBe(3600 + 900);
  expect(columns[0]?.title(1)).toBe("1 hour");
  expect(normalize(countdown, 10 * 3600 * 60 * 24, {})).toBe(24 * 3600 - 300);
});

test("normalizing rounds to the minute interval and applies the limits", () => {
  const both = config(Mode.DateAndTime, { interval: 15 });
  expect(normalize(both, NOON + 100, {})).toBe(NOON);
  expect(normalize(both, NOON, { maximum: NOON - 1800 })).toBe(NOON - 1800);
  expect(normalize(both, NOON, { minimum: NOON + 900 })).toBe(NOON + 900);
});

test("wall-clock fields in a zone map back to the instant", () => {
  const tokyo = { name: "Asia/Tokyo", offset: 32400 };
  expect(instantAt(tokyo, { year: 2013, month: 12, day: 18, hour: 9, minute: 0 })).toBe(
    Date.UTC(2013, 11, 18, 0, 0) / 1000,
  );
});
