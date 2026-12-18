import { doubleBits, doubleFromBigInt, doubleFromBits, doubleWords } from "../../abi/scalars";
import { REFERENCE_DATE_UNIX_SECONDS } from "../../foundation/dates";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument, type HostMethod } from "../../objc/host";
import { objectResult } from "../host";
import { classPointer, type UiContext } from "../touch/context";
import { Mode } from "./model";
import type { PickerBridge } from "./pickers";
import { MAX_MINUTE_INTERVAL, MINUTES_PER_HOUR } from "./state";

/** The property accessors of UIDatePicker. */
export function installDateProperties(
  ctx: UiContext,
  bridge: PickerBridge,
  method: (selector: string, body: HostMethod) => void,
): void {
  const { send } = ctx;
  const instant = async (date: number): Promise<number> => {
    const result = await send(date, "timeIntervalSinceReferenceDate");
    return (
      (typeof result === "bigint" ? doubleFromBigInt(result) : 0) + REFERENCE_DATE_UNIX_SECONDS
    );
  };
  const toDate = async (seconds: number): Promise<number> =>
    objectResult(
      await send(classPointer(ctx.names, "NSDate"), "dateWithTimeIntervalSinceReferenceDate:", [
        ...doubleWords(seconds - REFERENCE_DATE_UNIX_SECONDS),
      ]),
    );
  const optionalDate = async (seconds: number | undefined): Promise<number> =>
    seconds === undefined ? 0 : toDate(seconds);
  const assignDate = async (self: number, date: number): Promise<void> => {
    if (!date) throw new GuestRaise(ExceptionName.InvalidArgument, "UIDatePicker: date is nil");
    await bridge.assign(self, await instant(date));
  };
  method("date", (self) => toDate(bridge.state(self).date));
  method("setDate:", (self, args) => assignDate(self, args(Argument.First)));
  method("setDate:animated:", (self, args) => assignDate(self, args(Argument.First)));
  for (const [name, field] of [
    ["minimumDate", "minimum"],
    ["maximumDate", "maximum"],
  ] as const) {
    method(name, async (self) => optionalDate(bridge.state(self)[field]));
    method(`set${name.charAt(0).toUpperCase()}${name.slice(1)}:`, async (self, args) => {
      const date = args(Argument.First);
      bridge.state(self)[field] = date ? await instant(date) : undefined;
      await bridge.assign(self, bridge.state(self).date);
    });
  }
  method("datePickerMode", (self) => bridge.state(self).mode);
  method("setDatePickerMode:", async (self, args) => {
    const mode = args(Argument.First);
    if (mode < Mode.Time || mode > Mode.CountDown)
      throw new GuestRaise(ExceptionName.InvalidArgument, `UIDatePicker: invalid mode ${mode}`);
    bridge.state(self).mode = mode;
    await bridge.assign(
      self,
      mode === Mode.CountDown ? bridge.state(self).duration : bridge.state(self).date,
    );
  });
  method("minuteInterval", (self) => bridge.state(self).interval);
  method("setMinuteInterval:", async (self, args) => {
    const interval = args(Argument.First),
      state = bridge.state(self);
    state.interval =
      interval >= 1 && interval <= MAX_MINUTE_INTERVAL && MINUTES_PER_HOUR % interval === 0
        ? interval
        : 1;
    await bridge.assign(self, state.date);
  });
  method("countDownDuration", (self) => doubleBits(bridge.state(self).duration));
  method("setCountDownDuration:", async (self, args) => {
    const duration = doubleFromBits(args(Argument.First), args(Argument.Second));
    bridge.state(self).duration = duration;
    await bridge.assign(self, duration);
  });
}
