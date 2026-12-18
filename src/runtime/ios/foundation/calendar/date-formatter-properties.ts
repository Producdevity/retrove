import { Argument } from "../../objc/host";
import type { DateFormatterHost } from "./date-formatter";
import type { FormatterState } from "./date-formatter-state";
import { meridiemName } from "./date-pattern-tokens";
import { SYMBOLS, symbolValues } from "./symbols";
import { MILLISECONDS_PER_SECOND } from "./zone";

const CLASS = "NSDateFormatter";
/** 1582-10-15 00:00 UTC, when the Gregorian calendar replaced the Julian one. */
const GREGORIAN_START = Date.parse("1582-10-15T00:00:00Z") / MILLISECONDS_PER_SECOND;
const MERIDIEM_SYMBOLS = { AMSymbol: false, PMSymbol: true } as const;
const capitalized = (name: string): string => `${name[0]?.toUpperCase() ?? ""}${name.slice(1)}`;

/** Replaces a retained object reference held in the state. */
async function swap(
  host: DateFormatterHost,
  state: FormatterState,
  field: "locale" | "calendar",
  value: number,
): Promise<void> {
  const previous = state[field];
  state[field] = value ? host.retain(value) : 0;
  if (previous) await host.release(previous);
}

export function installFormatterProperties(
  host: DateFormatterHost,
  get: (self: number) => FormatterState,
  forget: (self: number) => void,
): void {
  const date = (value: number | undefined): number =>
    value === undefined ? 0 : host.createDate(value);
  const flag = (selector: string, setter: string, field: "lenient" | "relative"): void => {
    host.method(CLASS, false, selector, (self) => Number(get(self)[field]));
    host.method(CLASS, false, setter, (self, args) => {
      get(self)[field] = args(Argument.First) !== 0;
    });
  };
  flag("isLenient", "setLenient:", "lenient");
  flag("doesRelativeDateFormatting", "setDoesRelativeDateFormatting:", "relative");
  host.method(CLASS, false, "timeZone", (self) => host.createZone(get(self).zone));
  host.method(CLASS, false, "setTimeZone:", (self, args) => {
    get(self).zone = args(Argument.First) ? host.zone(args(Argument.First)) : host.defaultZone();
  });
  host.method(CLASS, false, "locale", (self) => get(self).locale || host.currentLocale());
  host.method(CLASS, false, "setLocale:", (self, args) =>
    swap(host, get(self), "locale", args(Argument.First)),
  );
  host.method(CLASS, false, "calendar", (self) => get(self).calendar || host.defaultCalendar());
  host.method(CLASS, false, "setCalendar:", (self, args) =>
    swap(host, get(self), "calendar", args(Argument.First)),
  );
  host.method(CLASS, false, "twoDigitStartDate", (self) => date(get(self).twoDigitStart));
  host.method(CLASS, false, "setTwoDigitStartDate:", (self, args) => {
    get(self).twoDigitStart = args(Argument.First)
      ? new Date(host.unixSeconds(args(Argument.First)) * MILLISECONDS_PER_SECOND).getUTCFullYear()
      : undefined;
  });
  host.method(CLASS, false, "defaultDate", (self) => date(get(self).defaultDate));
  host.method(CLASS, false, "setDefaultDate:", (self, args) => {
    get(self).defaultDate = args(Argument.First)
      ? host.unixSeconds(args(Argument.First))
      : undefined;
  });
  host.method(CLASS, false, "gregorianStartDate", (self) =>
    host.createDate(get(self).gregorianStart ?? GREGORIAN_START),
  );
  host.method(CLASS, false, "setGregorianStartDate:", (self, args) => {
    get(self).gregorianStart = args(Argument.First)
      ? host.unixSeconds(args(Argument.First))
      : undefined;
  });
  host.method(CLASS, false, "generatesCalendarDates", (self) =>
    Number(get(self).generatesCalendarDates),
  );
  host.method(CLASS, false, "setGeneratesCalendarDates:", (self, args) => {
    get(self).generatesCalendarDates = args(Argument.First) !== 0;
  });
  installSymbols(host, get);
  host.method(CLASS, false, "dealloc", async (self) => {
    const state = get(self);
    forget(self);
    if (state.locale) await host.release(state.locale);
    if (state.calendar) await host.release(state.calendar);
    host.destroy(self);
  });
}

function installSymbols(host: DateFormatterHost, get: (self: number) => FormatterState): void {
  const identifier = (self: number): string => host.localeIdentifier(get(self).locale);
  for (const selector of Object.keys(SYMBOLS)) {
    host.method(CLASS, false, selector, (self) =>
      host.property(
        get(self).overrides.get(selector) ?? symbolValues(selector, identifier(self)) ?? [],
      ),
    );
    host.method(CLASS, false, `set${capitalized(selector)}:`, (self, args) => {
      get(self).overrides.set(
        selector,
        host.items(args(Argument.First)).map((item) => host.text(item)),
      );
    });
  }
  for (const [selector, afternoon] of Object.entries(MERIDIEM_SYMBOLS)) {
    host.method(CLASS, false, selector, (self) =>
      host.string(
        meridiemName({ identifier: identifier(self), overrides: get(self).overrides }, afternoon),
      ),
    );
    host.method(CLASS, false, `set${capitalized(selector)}:`, (self, args) => {
      get(self).overrides.set(selector, [host.text(args(Argument.First))]);
    });
  }
}
