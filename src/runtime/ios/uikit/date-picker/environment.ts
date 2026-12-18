import { namedZone } from "../../foundation/calendar/zone";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument, type HostMethod } from "../../objc/host";
import { objectResult } from "../host";
import { classPointer, type UiContext } from "../touch/context";
import type { PickerBridge } from "./pickers";

const SUPPORTED_CALENDARS: readonly string[] = ["gregorian", "iso8601"];

/** The locale, time zone and calendar of a UIDatePicker; dates are always shown on the Gregorian calendar. */
export function installDateEnvironment(
  ctx: UiContext,
  bridge: PickerBridge,
  calendars: Map<number, number>,
  method: (selector: string, body: HostMethod) => void,
): void {
  const { send } = ctx;
  const text = async (object: number, selector: string): Promise<string> =>
    ctx.text(objectResult(await send(object, selector)));
  method("locale", async (self) =>
    objectResult(
      await send(classPointer(ctx.names, "NSLocale"), "localeWithLocaleIdentifier:", [
        ctx.string(bridge.state(self).locale.replaceAll("-", "_")),
      ]),
    ),
  );
  method("setLocale:", async (self, args) => {
    const locale = args(Argument.First),
      state = bridge.state(self);
    state.locale = locale ? (await text(locale, "localeIdentifier")).replaceAll("_", "-") : "en-US";
    await bridge.show(self);
  });
  method("timeZone", async (self) =>
    objectResult(
      await send(classPointer(ctx.names, "NSTimeZone"), "timeZoneWithName:", [
        ctx.string(bridge.state(self).zone.name),
      ]),
    ),
  );
  method("setTimeZone:", async (self, args) => {
    const zone = args(Argument.First),
      state = bridge.state(self);
    if (zone) state.zone = namedZone(await text(zone, "name")) ?? state.zone;
    await bridge.assign(self, state.date);
  });
  method("calendar", async (self) => {
    const held = calendars.get(self);
    if (held) return held;
    return objectResult(await send(classPointer(ctx.names, "NSCalendar"), "currentCalendar"));
  });
  method("setCalendar:", async (self, args) => {
    const calendar = args(Argument.First);
    if (calendar && !SUPPORTED_CALENDARS.includes(await text(calendar, "calendarIdentifier")))
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "UIDatePicker renders only the Gregorian calendar.",
      );
    const previous = calendars.get(self);
    if (previous) await ctx.releaseFromHost(previous);
    if (calendar) calendars.set(self, ctx.retain(calendar));
    else calendars.delete(self);
  });
}
