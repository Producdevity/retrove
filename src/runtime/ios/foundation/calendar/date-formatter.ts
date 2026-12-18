import { Argument } from "../../objc/host";
import type { FoundationHost } from "../../objc/host";
import type { FormatterState } from "./date-formatter-state";
import { symbolsOf } from "./date-formatter-state";
import { installFormatterProperties } from "./date-formatter-properties";
import { formatPattern } from "./date-pattern-format";
import type { FormatContext } from "./date-pattern-format";
import { parsePrefix } from "./date-pattern-parse";
import type { Parsed } from "./date-pattern-fields";
import { patternForStyles, patternForTemplate } from "./date-patterns";
import { BEHAVIOR_10_4, installBehavior } from "./date-formatter-behavior";
import type { TimeZone } from "./zone";

export interface DateFormatterHost extends FoundationHost {
  unixSeconds(date: number): number;
  createDate(unixSeconds: number): number;
  zone(pointer: number): TimeZone;
  defaultZone(): TimeZone;
  createZone(zone: TimeZone): number;
  defaultCalendar(): number;
  localeIdentifier(locale: number): string;
  currentLocale(): number;
  items(array: number): number[];
  property(value: unknown): number;
  read(address: number): number;
}
const CLASS = "NSDateFormatter";
const TWO_DIGIT_WINDOW_YEARS = 80;
const WORD = Uint32Array.BYTES_PER_ELEMENT;
export { formatPattern, parsePrefix };

/** Formats with a pattern in the English locale; the shape NSDateFormatter's tests exercise. */
export function parsePattern(pattern: string, text: string, zone: TimeZone): number | undefined {
  const context: FormatContext = { symbols: { identifier: "en_US", overrides: new Map() }, zone };
  const parsed = parsePrefix(pattern, text.trim(), 0, context, {
    lenient: false,
    twoDigitStart: new Date().getUTCFullYear() - TWO_DIGIT_WINDOW_YEARS,
    base: 0,
  });
  return parsed && parsed.consumed === text.trim().length ? parsed.unix : undefined;
}

export function installDateFormatter(host: DateFormatterHost): void {
  host.hostClass(CLASS, "NSObject");
  const states = new Map<number, FormatterState>();
  const defaults = { behavior: BEHAVIOR_10_4 };
  const get = (self: number): FormatterState => {
    let state = states.get(self);
    if (!state) {
      state = {
        pattern: "",
        dateStyle: 0,
        timeStyle: 0,
        zone: host.defaultZone(),
        locale: 0,
        calendar: 0,
        lenient: false,
        relative: false,
        overrides: new Map(),
        defaultDate: undefined,
        twoDigitStart: undefined,
        behavior: defaults.behavior,
        generatesCalendarDates: false,
        gregorianStart: undefined,
      };
      states.set(self, state);
    }
    return state;
  };
  const identifier = (state: FormatterState): string => host.localeIdentifier(state.locale);
  const patternOf = (state: FormatterState): string =>
    state.pattern || patternForStyles(state.dateStyle, state.timeStyle, identifier(state));
  const context = (state: FormatterState): FormatContext => ({
    symbols: symbolsOf(state, identifier(state)),
    zone: state.zone,
  });
  const parse = (state: FormatterState, text: string, start: number): Parsed | undefined =>
    parsePrefix(patternOf(state), text, start, context(state), {
      lenient: state.lenient,
      twoDigitStart: state.twoDigitStart ?? new Date().getUTCFullYear() - TWO_DIGIT_WINDOW_YEARS,
      base: state.defaultDate ?? 0,
    });
  host.method(CLASS, false, "init", (self) => {
    get(self);
    return self;
  });
  host.method(CLASS, false, "dateFormat", (self) => host.string(patternOf(get(self))));
  host.method(CLASS, false, "setDateFormat:", (self, args) => {
    get(self).pattern = args(Argument.First) ? host.text(args(Argument.First)) : "";
  });
  host.method(CLASS, false, "dateStyle", (self) => get(self).dateStyle);
  host.method(CLASS, false, "setDateStyle:", (self, args) => {
    Object.assign(get(self), { dateStyle: args(Argument.First), pattern: "" });
  });
  host.method(CLASS, false, "timeStyle", (self) => get(self).timeStyle);
  host.method(CLASS, false, "setTimeStyle:", (self, args) => {
    Object.assign(get(self), { timeStyle: args(Argument.First), pattern: "" });
  });
  installBehavior(host, get, defaults);
  host.method(CLASS, false, "stringFromDate:", (self, args) => {
    const state = get(self);
    return args(Argument.First)
      ? host.string(
          formatPattern(patternOf(state), host.unixSeconds(args(Argument.First)), context(state)),
        )
      : 0;
  });
  installParsing(host, get, parse);
  installFormatterProperties(host, get, (self) => {
    states.delete(self);
  });
}

type Parser = (state: FormatterState, text: string, start: number) => Parsed | undefined;

function installParsing(
  host: DateFormatterHost,
  get: (self: number) => FormatterState,
  parse: Parser,
): void {
  const dateFromString = (self: number, source: number): number => {
    if (!source) return 0;
    const state = get(self),
      text = host.text(source);
    const parsed = parse(state, text, 0);
    const rest = parsed ? text.slice(parsed.consumed) : "";
    const complete = state.lenient ? rest.trim() === "" : rest === "";
    return parsed && complete ? host.createDate(parsed.unix) : 0;
  };
  host.method(CLASS, false, "dateFromString:", (self, args) =>
    dateFromString(self, args(Argument.First)),
  );
  host.method(CLASS, false, "getObjectValue:forString:range:error:", (self, args) => {
    const source = args(Argument.Second);
    if (!source) return 0;
    const rangeAt = args(Argument.Third);
    const start = rangeAt ? host.read(rangeAt) : 0;
    const text = rangeAt
      ? host.text(source).slice(0, start + host.read(rangeAt + WORD))
      : host.text(source);
    const parsed = parse(get(self), text, start);
    if (!parsed) return 0;
    if (rangeAt) host.write(rangeAt + WORD, parsed.consumed);
    if (args(Argument.First)) host.write(args(Argument.First), host.createDate(parsed.unix));
    return 1;
  });
  host.method(CLASS, true, "dateFormatFromTemplate:options:locale:", (_type, args) =>
    host.string(
      patternForTemplate(
        args(Argument.First) ? host.text(args(Argument.First)) : "",
        host.localeIdentifier(args(Argument.Third)),
      ),
    ),
  );
}
