import { SYMBOLS } from "../calendar/symbols";
import { patternForStyles } from "../calendar/date-patterns";
import { bridge } from "./bridge";
import { DateFormatterKey } from "./formatter-keys";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const CALENDAR = "NSCalendar";
const KEY_PREFIX = "kCFDateFormatter";
const MERIDIEMS: readonly string[] = [DateFormatterKey.AMSymbol, DateFormatterKey.PMSymbol];
const OBJECT_GETTERS: Readonly<Record<string, string>> = {
  [DateFormatterKey.TimeZone]: "timeZone",
  [DateFormatterKey.Calendar]: "calendar",
  [DateFormatterKey.TwoDigitStartDate]: "twoDigitStartDate",
  [DateFormatterKey.DefaultDate]: "defaultDate",
  [DateFormatterKey.GregorianStartDate]: "gregorianStartDate",
};
const OBJECT_SETTERS: Readonly<Record<string, string>> = {
  [DateFormatterKey.TimeZone]: "setTimeZone:",
  [DateFormatterKey.Calendar]: "setCalendar:",
  [DateFormatterKey.TwoDigitStartDate]: "setTwoDigitStartDate:",
  [DateFormatterKey.DefaultDate]: "setDefaultDate:",
};
const FLAGS: Readonly<Record<string, readonly [string, string]>> = {
  [DateFormatterKey.IsLenient]: ["isLenient", "setLenient:"],
  [DateFormatterKey.DoesRelativeDateFormatting]: [
    "doesRelativeDateFormatting",
    "setDoesRelativeDateFormatting:",
  ],
};
const capitalized = (name: string): string => `${name[0]?.toUpperCase() ?? ""}${name.slice(1)}`;

/** The NSDateFormatter property that holds the symbols behind a CFDateFormatter key, if any. */
function symbolProperty(key: string): string | undefined {
  const name = key.startsWith(KEY_PREFIX) ? key.slice(KEY_PREFIX.length) : "";
  if (MERIDIEMS.includes(key)) return name;
  const property = `${name[0]?.toLowerCase() ?? ""}${name.slice(1)}`;
  return property in SYMBOLS ? property : undefined;
}

/** CFDateFormatterCopyProperty and CFDateFormatterSetProperty over the bridged NSDateFormatter. */
export function dateFormatterProperties(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const text = (key: number): string => (key ? host.text(key) : "");
  const defaultFormat = async (self: number): Promise<number> => {
    const locale = tools.pointer(await host.send(self, "locale"));
    const identifier = tools.pointer(await host.send(locale, "localeIdentifier"));
    const [dateStyle, timeStyle] = await Promise.all(
      ["dateStyle", "timeStyle"].map(async (selector) => Number(await host.send(self, selector))),
    );
    return host.makeString(patternForStyles(dateStyle ?? 0, timeStyle ?? 0, host.text(identifier)));
  };
  const copyProperty = async (self: number, key: string): Promise<number> => {
    const flag = FLAGS[key];
    if (flag) return host.retain(host.foundation.number(Boolean(await host.send(self, flag[0]))));
    const getter = OBJECT_GETTERS[key] ?? symbolProperty(key);
    if (getter) return tools.copy(self, getter);
    if (key === DateFormatterKey.DefaultFormat) return defaultFormat(self);
    if (key !== DateFormatterKey.CalendarName) return 0;
    const calendar = tools.pointer(await host.send(self, "calendar"));
    return tools.copy(calendar, "calendarIdentifier");
  };
  const setProperty = async (self: number, key: string, value: number): Promise<void> => {
    const flag = FLAGS[key];
    if (flag) {
      await host.send(self, flag[1], [host.foundation.unbox(value) === true ? 1 : 0]);
      return;
    }
    const setter =
      OBJECT_SETTERS[key] ??
      (symbolProperty(key) && `set${capitalized(symbolProperty(key) ?? "")}:`);
    if (setter) await host.send(self, setter, [value]);
    else if (key === DateFormatterKey.CalendarName && value) {
      const calendar = tools.pointer(
        await host.send(tools.cls(CALENDAR), "calendarWithIdentifier:", [value]),
      );
      if (calendar) await host.send(self, "setCalendar:", [calendar]);
    }
  };
  return {
    _CFDateFormatterCopyProperty: (a) => copyProperty(a(0), text(a(Argument.Second))),
    _CFDateFormatterSetProperty: (a) =>
      setProperty(a(0), text(a(Argument.Second)), a(Argument.Third)),
  };
}
