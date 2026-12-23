import { COMPONENT_UNDEFINED } from "../calendar/gregorian";
import { ExceptionName, GuestRaise } from "../exceptions";
import type { ObjectCoding } from "./object-coding";

/** The key of each component under its getter. */
const INTEGERS = [
  ["era", "NS.era"],
  ["year", "NS.year"],
  ["quarter", "NS.quarter"],
  ["month", "NS.month"],
  ["day", "NS.day"],
  ["hour", "NS.hour"],
  ["minute", "NS.minute"],
  ["second", "NS.second"],
  ["nanosecond", "NS.nanosec"],
  ["weekOfYear", "NS.weekOfYear"],
  ["weekOfMonth", "NS.weekOfMonth"],
  ["yearForWeekOfYear", "NS.yearForWOY"],
  ["weekday", "NS.weekday"],
  ["weekdayOrdinal", "NS.weekdayOrdinal"],
] as const;
const OBJECTS = [
  ["calendar", "NS.calendar", "NSCalendar"],
  ["timeZone", "NS.timezone", "NSTimeZone"],
] as const;
const LEAP_MONTH = "NS.isLeapMonth";
/** Only read: no description of Foundation's archives gives a key for the old `week`. */
const WEEK = ["week", "NS.week"] as const;

const setter = (getter: string): string =>
  `set${getter.slice(0, 1).toUpperCase()}${getter.slice(1)}:`;

/** Date components are archived without those that are not set. */
export const dateComponentsCoding: ObjectCoding = {
  async encode(self, writer) {
    const { host } = writer;
    if ((await host.send(self, "week")) !== COMPONENT_UNDEFINED)
      throw new GuestRaise(
        ExceptionName.InvalidArchiveOperation,
        "NSDateComponents with a week cannot be archived; weekOfYear and weekOfMonth can",
      );
    for (const [getter, key, className] of OBJECTS) {
      const object = Number(await host.send(self, getter));
      if (host.isKind(object, className)) await writer.object(key, object);
    }
    for (const [getter, key] of INTEGERS) {
      const value = Number(await host.send(self, getter));
      if (value !== COMPONENT_UNDEFINED) await writer.integer(key, value);
    }
    if (Number(await host.send(self, "isLeapMonth"))) await writer.words("flag", LEAP_MONTH, [1]);
  },
  async decode(self, reader) {
    const { host } = reader;
    const components = Number(await host.send(self, "init"));
    for (const [getter, key, className] of OBJECTS)
      if (await reader.object(key))
        await host.send(components, setter(getter), [await reader.required(key, className)]);
    for (const [getter, key] of [...INTEGERS, WEEK])
      if (await reader.has(key))
        await host.send(components, setter(getter), await reader.words("integer", key));
    if (await reader.integer(LEAP_MONTH)) await host.send(components, "setLeapMonth:", [1]);
    return components;
  },
};
