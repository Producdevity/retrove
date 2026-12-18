import { REFERENCE_DATE_UNIX_SECONDS } from "../dates";
import { Argument } from "../../objc/host";
import type { FoundationHost } from "../../objc/host";
import type { StructureRegistrar } from "../../objc/registrars";
import { installCalendarQueries } from "./calendar-queries";
import { composeGregorian } from "./composition";
import { installComponents } from "./components";
import type { ComponentValues } from "./components";
import { installDateDescriptions } from "./date-descriptions";
import { installDateFormatter } from "./date-formatter";
import { CalendarFlag, gregorianComponents } from "./gregorian";
import type { CalendarRules } from "./gregorian";
import { languageTag, meridiem, SYMBOLS, symbolValues, weekInfo } from "./symbols";
import { installTimeZones } from "./time-zones";
import type { TimeZones } from "./time-zones";

export interface CalendarHost extends FoundationHost {
  referenceTime(pointer: number): number;
  createDate(seconds: number): number;
  property(value: unknown): number;
  unbox(pointer: number): unknown;
  structureMethod: StructureRegistrar;
  /** The ICU identifier of an NSLocale; nil means the current locale. */
  localeIdentifier: (locale: number) => string;
  currentLocale: () => number;
  items: (array: number) => number[];
  read: (address: number) => number;
}
const CALENDAR_CLASS = "NSCalendar";
const GREGORIAN_IDENTIFIER = "gregorian";
const ISO8601_IDENTIFIER = "iso8601";
const ISO_WEEK = { firstWeekday: 2, minimumDays: 4 } as const;
const MERIDIEM_SELECTORS = { AMSymbol: false, PMSymbol: true } as const;

interface CalendarState extends CalendarRules {
  identifier: string;
  locale: number;
  explicitWeek: boolean;
}
interface Store {
  calendars: Map<number, CalendarState>;
  state: (pointer: number) => CalendarState;
  zones: TimeZones;
  define: (pointer: number, identifier: string) => number;
  weekFor: (
    identifier: string,
    locale: number,
  ) => Pick<CalendarRules, "firstWeekday" | "minimumDays">;
}

export function installCalendars(host: CalendarHost): void {
  const dateSeconds = (pointer: number): number =>
    host.referenceTime(pointer) + REFERENCE_DATE_UNIX_SECONDS;
  const zones = installTimeZones({
    ...host,
    dateSeconds,
    localeTag: (locale) => languageTag(host.localeIdentifier(locale)),
  });
  installDateDescriptions(host, {
    unixSeconds: dateSeconds,
    defaultZone: zones.defaultZone,
    localeIdentifier: host.localeIdentifier,
  });
  const cls = host.hostClass(CALENDAR_CLASS, "NSObject");
  const calendars = new Map<number, CalendarState>();
  const state = (pointer: number): CalendarState => {
    const found = calendars.get(pointer);
    if (!found) throw new Error("Uninitialized NSCalendar receiver.");
    return found;
  };
  const weekFor: Store["weekFor"] = (identifier, locale) =>
    identifier === ISO8601_IDENTIFIER ? ISO_WEEK : weekInfo(host.localeIdentifier(locale));
  const define = (pointer: number, identifier: string): number => {
    calendars.set(pointer, {
      identifier,
      zone: zones.defaultZone(),
      ...weekFor(identifier, 0),
      locale: 0,
      explicitWeek: false,
    });
    return pointer;
  };
  const store: Store = { calendars, state, zones, define, weekFor };
  installDateFormatter({
    ...host,
    unixSeconds: dateSeconds,
    createDate: (seconds) => host.createDate(seconds),
    zone: (pointer) => zones.get(pointer),
    defaultZone: zones.defaultZone,
    createZone: zones.create,
    defaultCalendar: () => host.autorelease(define(host.alloc(cls), GREGORIAN_IDENTIFIER)),
  });
  installConstructors(host, store, cls);
  installSettings(host, store, cls);
  const components = installComponents(host, {
    zones,
    calendarZone: (calendar) => state(calendar).zone,
  });
  const created = (self: number, mask: number, fields: ComponentValues): number =>
    components.create(fields, {
      ...(mask & CalendarFlag.Calendar ? { calendar: self } : {}),
      ...(mask & CalendarFlag.TimeZone ? { zone: state(self).zone } : {}),
    });
  host.method(CALENDAR_CLASS, false, "components:fromDate:", (self, args) =>
    created(
      self,
      args(0),
      gregorianComponents(dateSeconds(args(Argument.Second)), state(self), args(0)),
    ),
  );
  host.method(CALENDAR_CLASS, false, "dateFromComponents:", (self, args) => {
    const fields = components.values.get(args(0));
    if (!fields) throw new Error("NSCalendar requires initialized NSDateComponents.");
    return host.createDate(composeGregorian(fields, state(self).zone));
  });
  installSymbols(host, (self) => host.localeIdentifier(state(self).locale));
  installCalendarQueries(host, {
    rules: state,
    seconds: dateSeconds,
    created,
    values: components.values,
  });
  host.method(CALENDAR_CLASS, false, "dealloc", async (self) => {
    const locale = calendars.get(self)?.locale;
    calendars.delete(self);
    if (locale) await host.release(locale);
    host.destroy(self);
  });
}

function installConstructors(host: CalendarHost, store: Store, cls: number): void {
  const initialize = async (self: number, identifier: number): Promise<number> => {
    const name = identifier ? host.text(identifier) : "";
    if (name === GREGORIAN_IDENTIFIER || name === ISO8601_IDENTIFIER)
      return store.define(self, name);
    await host.release(self);
    return 0;
  };
  host.method(CALENDAR_CLASS, false, "initWithCalendarIdentifier:", (self, args) =>
    initialize(self, args(0)),
  );
  host.method(CALENDAR_CLASS, true, "calendarWithIdentifier:", async (type, args) => {
    const calendar = await initialize(host.alloc(type), args(0));
    return calendar ? host.autorelease(calendar) : 0;
  });
  for (const selector of ["currentCalendar", "autoupdatingCurrentCalendar"])
    host.method(CALENDAR_CLASS, true, selector, () =>
      host.autorelease(store.define(host.alloc(cls), GREGORIAN_IDENTIFIER)),
    );
  host.method(CALENDAR_CLASS, false, "calendarIdentifier", (self) =>
    host.string(store.state(self).identifier),
  );
}

function installSettings(host: CalendarHost, store: Store, cls: number): void {
  const { state } = store;
  host.method(CALENDAR_CLASS, false, "timeZone", (self) => store.zones.create(state(self).zone));
  // A nil zone resets the calendar to the default time zone.
  host.method(CALENDAR_CLASS, false, "setTimeZone:", (self, args) => {
    state(self).zone = args(0) ? store.zones.get(args(0)) : store.zones.defaultZone();
  });
  host.method(CALENDAR_CLASS, false, "firstWeekday", (self) => state(self).firstWeekday);
  host.method(CALENDAR_CLASS, false, "setFirstWeekday:", (self, args) => {
    Object.assign(state(self), { firstWeekday: args(0), explicitWeek: true });
  });
  host.method(CALENDAR_CLASS, false, "minimumDaysInFirstWeek", (self) => state(self).minimumDays);
  host.method(CALENDAR_CLASS, false, "setMinimumDaysInFirstWeek:", (self, args) => {
    Object.assign(state(self), { minimumDays: args(0), explicitWeek: true });
  });
  host.method(
    CALENDAR_CLASS,
    false,
    "locale",
    (self) => state(self).locale || host.currentLocale(),
  );
  host.method(CALENDAR_CLASS, false, "setLocale:", async (self, args) => {
    const calendar = state(self);
    const previous = calendar.locale;
    calendar.locale = args(0) ? host.retain(args(0)) : 0;
    if (!calendar.explicitWeek)
      Object.assign(calendar, store.weekFor(calendar.identifier, calendar.locale));
    if (previous) await host.release(previous);
  });
  for (const selector of ["copy", "copyWithZone:"])
    host.method(CALENDAR_CLASS, false, selector, (self) => {
      const copy = host.alloc(cls);
      const source = state(self);
      store.calendars.set(copy, {
        ...source,
        locale: source.locale ? host.retain(source.locale) : 0,
      });
      return copy;
    });
}

function installSymbols(host: CalendarHost, identifier: (self: number) => string): void {
  for (const selector of Object.keys(SYMBOLS))
    host.method(CALENDAR_CLASS, false, selector, (self) =>
      host.property(symbolValues(selector, identifier(self)) ?? []),
    );
  for (const [selector, afternoon] of Object.entries(MERIDIEM_SELECTORS))
    host.method(CALENDAR_CLASS, false, selector, (self) =>
      host.string(meridiem(afternoon, identifier(self))),
    );
}
