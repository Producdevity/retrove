import type { FoundationHost } from "../../objc/host";
import { composeGregorian } from "./composition";
import { CalendarUnit, COMPONENT_UNDEFINED, componentField } from "./gregorian";
import type { DateComponent } from "./gregorian";
import type { TimeZones } from "./time-zones";
import type { TimeZone } from "./zone";

const COMPONENTS_CLASS = "NSDateComponents";
export type ComponentValues = Map<DateComponent, number>;
export interface ComponentsHost extends FoundationHost {
  createDate(unixSeconds: number): number;
}
export interface ComponentsApi {
  values: Map<number, ComponentValues>;
  /** A new autoreleased NSDateComponents holding the values. */
  create(values: ComponentValues, extras?: { calendar?: number; zone?: TimeZone }): number;
}
interface Services {
  zones: TimeZones;
  calendarZone(calendar: number): TimeZone;
}

export function installComponents(host: ComponentsHost, services: Services): ComponentsApi {
  const cls = host.hostClass(COMPONENTS_CLASS, "NSObject");
  const values = new Map<number, ComponentValues>();
  const componentZones = new Map<number, TimeZone>();
  const componentCalendars = new Map<number, number>();
  const leapMonths = new Set<number>();
  const valuesOf = (pointer: number): ComponentValues => {
    let existing = values.get(pointer);
    if (!existing) values.set(pointer, (existing = new Map()));
    return existing;
  };
  const replaceCalendar = async (self: number, calendar: number): Promise<void> => {
    const previous = componentCalendars.get(self);
    if (calendar) componentCalendars.set(self, host.retain(calendar));
    else componentCalendars.delete(self);
    if (previous) await host.release(previous);
  };
  const create: ComponentsApi["create"] = (fields, extras = {}) => {
    const pointer = host.alloc(cls);
    values.set(pointer, fields);
    if (extras.zone) componentZones.set(pointer, extras.zone);
    if (extras.calendar) componentCalendars.set(pointer, host.retain(extras.calendar));
    return host.autorelease(pointer);
  };
  host.method(COMPONENTS_CLASS, false, "setTimeZone:", (self, args) => {
    if (args(0)) componentZones.set(self, services.zones.get(args(0)));
    else componentZones.delete(self);
  });
  host.method(COMPONENTS_CLASS, false, "timeZone", (self) => {
    const zone = componentZones.get(self);
    return zone ? services.zones.create(zone) : 0;
  });
  host.method(COMPONENTS_CLASS, false, "setCalendar:", (self, args) =>
    replaceCalendar(self, args(0)),
  );
  host.method(COMPONENTS_CLASS, false, "calendar", (self) => componentCalendars.get(self) ?? 0);
  host.method(COMPONENTS_CLASS, false, "date", (self) => {
    const calendar = componentCalendars.get(self);
    const zone =
      componentZones.get(self) ?? (calendar ? services.calendarZone(calendar) : undefined);
    const fields = values.get(self);
    return zone && fields ? host.createDate(composeGregorian(fields, zone)) : 0;
  });
  host.method(COMPONENTS_CLASS, false, "isLeapMonth", (self) => Number(leapMonths.has(self)));
  host.method(COMPONENTS_CLASS, false, "setLeapMonth:", (self, args) => {
    if (args(0)) leapMonths.add(self);
    else leapMonths.delete(self);
  });
  for (const field of Object.keys(CalendarUnit)) {
    const name = componentField(field);
    host.method(
      COMPONENTS_CLASS,
      false,
      field,
      (self) => values.get(self)?.get(name) ?? COMPONENT_UNDEFINED,
    );
    host.method(
      COMPONENTS_CLASS,
      false,
      `set${field[0]?.toUpperCase()}${field.slice(1)}:`,
      (self, args) => {
        if (args(0) === COMPONENT_UNDEFINED) valuesOf(self).delete(name);
        else valuesOf(self).set(name, args(0) | 0);
      },
    );
  }
  host.method(COMPONENTS_CLASS, false, "dealloc", async (self) => {
    values.delete(self);
    componentZones.delete(self);
    leapMonths.delete(self);
    await replaceCalendar(self, 0);
    host.destroy(self);
  });
  return { values, create };
}
