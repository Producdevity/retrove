import { doubleBits, doubleFromBits, doubleWords } from "../../abi/scalars";
import { allocatorDenied } from "./allocator";
import { bridge } from "./bridge";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const TARGET_CLASS = "__CFRunLoopTimerTarget";
const TIMER_CLASS = "NSTimer";
const FIRE = "fire:";
/** CFRunLoopTimerCreate arguments: an allocator, then the fire date and interval doubles. */
const TimerArgument = { FireDate: 2, Interval: 4, Callout: 8, Context: 9 } as const;
/** Word offsets in CFRunLoopTimerContext. */
const Context = { Info: 1, Retain: 2, Release: 3 } as const;

interface Callout {
  readonly callout: number;
  readonly info: number;
  readonly release: number;
}

/** CFRunLoopTimer as the NSTimer a run loop already schedules, with a host target that calls the guest. */
export function timerFunctions(host: CoreFoundationHost): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const callouts = new Map<number, Callout>();
  let selector = 0;
  host.hostClass(TARGET_CLASS, "NSObject");
  host.method(TARGET_CLASS, false, FIRE, async (self, args) => {
    const target = callouts.get(self);
    if (target) await host.callGuest(target.callout, [args(0), target.info]);
  });
  host.method(TARGET_CLASS, false, "dealloc", async (self) => {
    const target = callouts.get(self);
    callouts.delete(self);
    if (target?.release) await host.callGuest(target.release, [target.info]);
    host.destroy(self);
  });
  const word = (context: number, index: number): number =>
    host.read(context + index * Int32Array.BYTES_PER_ELEMENT);
  return {
    _CFRunLoopTimerCreate: async (a) => {
      const callout = a(TimerArgument.Callout);
      if (!callout || allocatorDenied(host, a(0))) return 0;
      const context = a(TimerArgument.Context);
      const retain = context ? word(context, Context.Retain) : 0;
      const given = context ? word(context, Context.Info) : 0;
      const info = retain ? await host.callGuest(retain, [given]) : given;
      const target = host.alloc(tools.cls(TARGET_CLASS));
      callouts.set(target, {
        callout,
        info,
        release: context ? word(context, Context.Release) : 0,
      });
      selector ||= host.utf8(host.makeString(FIRE));
      const interval = doubleFromBits(a(TimerArgument.Interval), a(TimerArgument.Interval + 1));
      const timer = tools.pointer(
        await host.send(
          host.alloc(tools.cls(TIMER_CLASS)),
          "initWithFireDate:interval:target:selector:userInfo:repeats:",
          [
            await tools.date(
              doubleFromBits(a(TimerArgument.FireDate), a(TimerArgument.FireDate + 1)),
            ),
            ...doubleWords(Math.max(interval, 0)),
            target,
            selector,
            0,
            Number(interval > 0),
          ],
        ),
      );
      await host.release(target);
      return timer;
    },
    _CFRunLoopTimerInvalidate: (a) => host.send(a(0), "invalidate"),
    _CFRunLoopTimerIsValid: (a) => host.send(a(0), "isValid"),
    _CFRunLoopTimerGetInterval: (a) => host.send(a(0), "timeInterval"),
    _CFRunLoopTimerGetNextFireDate: async (a) => {
      const date = tools.pointer(await host.send(a(0), "fireDate"));
      return doubleBits(date ? await tools.absolute(date) : 0);
    },
    _CFRunLoopTimerSetNextFireDate: async (a) => {
      await host.send(a(0), "setFireDate:", [
        await tools.date(doubleFromBits(a(Argument.Third), a(Argument.Fourth))),
      ]);
    },
  };
}
