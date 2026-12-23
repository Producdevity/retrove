import type { ToolboxFunctions } from "../host";
import type { GuestMemory } from "../../../memory/guest-memory";
import { read32 } from "../../../memory/guest-memory";
import { fromWords } from "./words";

const REFERENCE_DATE = 978_307_200;
const TIMER = 0x500000;
const Timer = { Date: 1, High: 2, Callout: 7, Context: 8 } as const;
const After = { Low: 0, High: 1, Queue: 2, Context: 3, Function: 4 } as const;
const HIGH_WORD = 0x100000000;
const NANOSECONDS = 1e9;
const MILLISECONDS = 1000;

export interface Scheduled {
  /** Seconds from now. */
  readonly delay: number;
  /** The run loop and mode, or the queue. */
  readonly where: readonly number[];
  run(call: (proc: number, args: number[]) => Promise<unknown>): Promise<unknown>;
}

/** Run loop timers and dispatch_after, which wait here until the test runs them. */
export function fakeScheduling(memory: () => GuestMemory) {
  const scheduled: Scheduled[] = [],
    timers = new Map<number, Omit<Scheduled, "where">>();
  const functions: ToolboxFunctions = {
    _CFRunLoopGetCurrent: () => TIMER - 1,
    _CFRunLoopTimerCreate: (a) => {
      const at = TIMER + timers.size,
        info = read32(memory(), a(Timer.Context) + Uint32Array.BYTES_PER_ELEMENT),
        callout = a(Timer.Callout),
        date = fromWords(a(Timer.Date), a(Timer.High));
      timers.set(at, {
        delay: date + REFERENCE_DATE - Date.now() / MILLISECONDS,
        run: (call) => call(callout, [at, info]),
      });
      return at;
    },
    _CFRunLoopAddTimer: (a) => {
      const timer = timers.get(a(1));
      if (timer) scheduled.push({ ...timer, where: [a(0), a(After.Queue)] });
      return 0;
    },
    _dispatch_after_f: (a) => {
      const [context, work] = [a(After.Context), a(After.Function)],
        when = a(After.High) * HIGH_WORD + a(After.Low);
      scheduled.push({
        delay: when / NANOSECONDS - performance.now() / MILLISECONDS,
        where: [a(After.Queue)],
        run: (call) => call(work, [context]),
      });
      return 0;
    },
    _dispatch_retain: () => 0,
    _dispatch_release: () => 0,
    __Block_copy: (a) => a(0),
    __Block_release: () => 0,
    _CFRetain: (a) => a(0),
    _CFRelease: () => 0,
  };
  return { scheduled, functions };
}
