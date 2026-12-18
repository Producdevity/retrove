import type { DateSymbols } from "./date-pattern-tokens";
import type { TimeZone } from "./zone";

export interface FormatterState {
  pattern: string;
  dateStyle: number;
  timeStyle: number;
  zone: TimeZone;
  /** Retained NSLocale; 0 stands for the current locale. */
  locale: number;
  /** Retained NSCalendar; 0 stands for the default calendar. */
  calendar: number;
  lenient: boolean;
  relative: boolean;
  overrides: Map<string, readonly string[]>;
  /** Unix seconds that supply fields a parsed string leaves out. */
  defaultDate: number | undefined;
  twoDigitStart: number | undefined;
  behavior: number;
  generatesCalendarDates: boolean;
  /** Unix seconds set by setGregorianStartDate:; undefined keeps the default. */
  gregorianStart: number | undefined;
}

export const symbolsOf = (state: FormatterState, identifier: string): DateSymbols => ({
  identifier,
  overrides: state.overrides,
});
