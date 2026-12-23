import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { Argument as Arguments } from "../../libc/float-words";
import { isValid } from "../time/arithmetic";
import { timeArgument } from "../time/functions";
import { TimebaseStatus } from "./clock-status";
import type { Clocks } from "./clocks";
import type { Timebase } from "./timebase-model";
import type { TimebaseTimer } from "./timebase-timers";

const FIRE_TIME_WORD = 2;
type Kind = "run loop timer" | "dispatch source";
type Use = (base: Timebase, timer: TimebaseTimer) => Promise<void>;

/** The four functions that let a timebase drive run loop timers, or dispatch sources. */
function functionsFor(
  clocks: Clocks,
  kind: Kind,
  names: Readonly<Record<"add" | "remove" | "fireAt" | "fireNow", string>>,
): Record<string, CoreFoundationFunction> {
  const { timers } = clocks,
    isSource = kind === "dispatch source";
  const use = async (a: Arguments, action: Use): Promise<number> => {
    const [pointer, object] = [a(0), a(Argument.Second)];
    if (!pointer || !object) return TimebaseStatus.MissingRequiredParameter;
    const base = clocks.timebase(pointer),
      timer = base?.timers.get(object);
    if (!base || timer?.source !== isSource) return TimebaseStatus.InvalidParameter;
    await action(base, timer);
    return TimebaseStatus.Ok;
  };
  return {
    [names.add]: async (a) => {
      const [pointer, object] = [a(0), a(Argument.Second)],
        // Only run loop timers come with the run loop that runs them.
        complete = isSource || a(Argument.Third);
      if (!pointer || !object || !complete) return TimebaseStatus.MissingRequiredParameter;
      const usable = await timers.usable(object, isSource),
        base = clocks.timebase(pointer);
      if (usable === "short interval") return TimebaseStatus.TimerIntervalTooShort;
      if (usable === "no" || !base || base.timers.has(object))
        return TimebaseStatus.InvalidParameter;
      base.timers.set(object, timers.create(object, isSource));
      return TimebaseStatus.Ok;
    },
    [names.remove]: (a) =>
      use(a, async (base, timer) => {
        base.timers.delete(timer.object);
        await timers.release(timer);
      }),
    [names.fireAt]: (a) => {
      const pointer = a(0),
        time = timeArgument(a, FIRE_TIME_WORD);
      return use(a, (_base, timer) =>
        timers.schedule(timer, isValid(time) ? time : undefined, clocks.pace(pointer)),
      );
    },
    [names.fireNow]: (a) => use(a, (_base, timer) => timers.fireNow(timer)),
  };
}

export const timebaseTimerFunctions = (clocks: Clocks): Record<string, CoreFoundationFunction> => ({
  ...functionsFor(clocks, "run loop timer", {
    add: "_CMTimebaseAddTimer",
    remove: "_CMTimebaseRemoveTimer",
    fireAt: "_CMTimebaseSetTimerNextFireTime",
    fireNow: "_CMTimebaseSetTimerToFireImmediately",
  }),
  ...functionsFor(clocks, "dispatch source", {
    add: "_CMTimebaseAddTimerDispatchSource",
    remove: "_CMTimebaseRemoveTimerDispatchSource",
    fireAt: "_CMTimebaseSetTimerDispatchSourceNextFireTime",
    fireNow: "_CMTimebaseSetTimerDispatchSourceToFireImmediately",
  }),
});
