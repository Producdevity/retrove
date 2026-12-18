import { wallAt } from "../../foundation/calendar/gregorian";
import { MILLISECONDS_PER_SECOND, systemZone, type TimeZone } from "../../foundation/calendar/zone";
import {
  DATE_SPAN_DAYS,
  Mode,
  columnsFor,
  normalize,
  rowsFor,
  type Column,
  type PickerConfig,
} from "./model";

export const CLASS = "UIDatePicker";
export const DEFAULT_LOCALE = "en-US";
export const Frame = { X: 0, Y: 1, Width: 2, Height: 3 } as const;
export const DEFAULT_HEIGHT = 216;
export const FLEXIBLE_SIZE = 18;
export const MAX_MINUTE_INTERVAL = 30;
export const MINUTES_PER_HOUR = 60;

export interface DatePickerState {
  mode: number;
  /** Seconds since 1970. */
  date: number;
  minimum: number | undefined;
  maximum: number | undefined;
  interval: number;
  /** Seconds. */
  duration: number;
  locale: string;
  zone: TimeZone;
  calendar: number;
  picker: number;
  firstDay: number;
  columns: Column[];
}

export const nowSeconds = (): number => Date.now() / MILLISECONDS_PER_SECOND;

export function dateState(): DatePickerState {
  const zone = systemZone(),
    now = nowSeconds();
  const state: DatePickerState = {
    mode: Mode.DateAndTime,
    date: now,
    minimum: undefined,
    maximum: undefined,
    interval: 1,
    duration: 0,
    locale: DEFAULT_LOCALE,
    zone,
    calendar: 0,
    picker: 0,
    firstDay: 0,
    columns: [],
  };
  state.date = normalize(configOf(state), now, state);
  return state;
}

export function configOf(state: DatePickerState): PickerConfig {
  const today = Math.floor(wallAt(nowSeconds(), state.zone).dayNumber);
  return {
    mode: state.mode,
    zone: state.zone,
    locale: state.locale,
    interval: state.interval,
    firstDay: state.firstDay || today - DATE_SPAN_DAYS,
    today,
  };
}

/** Rebuilds the column layout and returns the row each column should show. */
export function layoutOf(state: DatePickerState): number[] {
  const config = configOf(state);
  state.firstDay = config.firstDay;
  state.columns = columnsFor(config);
  return rowsFor(config, value(state), state.columns);
}

export const value = (state: DatePickerState): number =>
  state.mode === Mode.CountDown ? state.duration : state.date;
