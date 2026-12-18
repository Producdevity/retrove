import { doubleBits, doubleFromBigInt, doubleFromBits, doubleWords } from "../../abi/scalars";
import { BLOCK_INVOKE_OFFSET } from "../host/constants";
import { allocatorDenied } from "./allocator";
import { bridge } from "./bridge";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const TARGET_CLASS = "__CFRunLoopTimerTarget";
const TIMER_CLASS = "NSTimer";
const FIRE = "fire:";
/** Arguments of CFRunLoopTimerCreate and CFRunLoopTimerCreateWithHandler; the iOS ABI packs doubles without alignment. */
const TimerArgument = {
  FireDate: 1,
  Interval: 3,
  Order: 6,
  Callout: 7,
  Block: 7,
  Context: 8,
} as const;
/** Word offsets in CFRunLoopTimerContext. */
const Context = { Info: 1, Retain: 2, Release: 3 } as const;
const CONTEXT_WORDS = 5;

interface Callout {
  /** The guest function, or 0 for a handler timer. */
  readonly callout: number;
  /** The copied block of a handler timer. */
  readonly block: number;
  readonly info: number;
  readonly release: number;
  readonly order: number;
  readonly context: readonly number[];
}

interface TimerState {
  readonly callouts: Map<number, Callout>;
  readonly targets: Map<number, { target: number; tolerance: number; repeats: boolean }>;
}

/** The host class an NSTimer targets: it calls the guest callout or block when the timer fires. */
function installTarget(host: CoreFoundationHost, { callouts, targets }: TimerState): void {
  host.hostClass(TARGET_CLASS, "NSObject");
  host.method(TARGET_CLASS, false, FIRE, async (self, args) => {
    const target = callouts.get(self);
    if (target?.block)
      await host.callGuest(host.read(target.block + BLOCK_INVOKE_OFFSET), [target.block, args(0)]);
    else if (target) await host.callGuest(target.callout, [args(0), target.info]);
  });
  host.method(TARGET_CLASS, false, "dealloc", async (self) => {
    const target = callouts.get(self);
    callouts.delete(self);
    for (const [timer, entry] of targets) if (entry.target === self) targets.delete(timer);
    if (target?.release) await host.callGuest(target.release, [target.info]);
    if (target?.block) await host.blocks().release(target.block);
    host.destroy(self);
  });
}

/** An NSTimer whose target runs `record`, started from the fire date and interval arguments. */
async function scheduleTimer(
  host: CoreFoundationHost,
  state: TimerState,
  selector: number,
  a: (index: number) => number,
  record: Callout,
): Promise<number> {
  const tools = bridge(host);
  const target = host.alloc(tools.cls(TARGET_CLASS));
  state.callouts.set(target, record);
  const interval = doubleFromBits(a(TimerArgument.Interval), a(TimerArgument.Interval + 1));
  const timer = tools.pointer(
    await host.send(
      host.alloc(tools.cls(TIMER_CLASS)),
      "initWithFireDate:interval:target:selector:userInfo:repeats:",
      [
        await tools.date(doubleFromBits(a(TimerArgument.FireDate), a(TimerArgument.FireDate + 1))),
        ...doubleWords(Math.max(interval, 0)),
        target,
        selector,
        0,
        Number(interval > 0),
      ],
    ),
  );
  state.targets.set(timer, { target, tolerance: 0, repeats: interval > 0 });
  await host.release(target);
  return timer;
}

type Schedule = (a: (index: number) => number, record: Callout) => Promise<number>;

function timerCreators(
  host: CoreFoundationHost,
  schedule: Schedule,
): Record<string, CoreFoundationFunction> {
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
      const words = Array.from({ length: CONTEXT_WORDS }, (_, index) =>
        context ? word(context, index) : 0,
      );
      words[Context.Info] = info;
      return schedule(a, {
        callout,
        block: 0,
        info,
        release: words[Context.Release] ?? 0,
        order: a(TimerArgument.Order) | 0,
        context: words,
      });
    },
    _CFRunLoopTimerCreateWithHandler: async (a) => {
      if (!a(TimerArgument.Block) || allocatorDenied(host, a(0))) return 0;
      const block = await host.blocks().copy(a(TimerArgument.Block));
      return schedule(a, {
        callout: 0,
        block,
        info: block,
        release: 0,
        order: a(TimerArgument.Order) | 0,
        context: [],
      });
    },
  };
}

/** CFRunLoopTimer as the NSTimer a run loop already schedules, with a host target that calls the guest. */
export function timerFunctions(host: CoreFoundationHost): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const state: TimerState = { callouts: new Map(), targets: new Map() };
  let selector = 0;
  installTarget(host, state);
  const record = (a: (index: number) => number): Callout | undefined => {
    const target = state.targets.get(a(0));
    return target && state.callouts.get(target.target);
  };
  return {
    ...timerCreators(host, (a, callout) => {
      selector ||= host.utf8(host.makeString(FIRE));
      return scheduleTimer(host, state, selector, a, callout);
    }),
    _CFRunLoopTimerInvalidate: (a) => host.send(a(0), "invalidate"),
    _CFRunLoopTimerIsValid: (a) => host.send(a(0), "isValid"),
    _CFRunLoopTimerGetInterval: (a) =>
      state.targets.get(a(0))?.repeats === false ? doubleBits(0) : host.send(a(0), "timeInterval"),
    _CFRunLoopTimerDoesRepeat: async (a) => {
      const known = state.targets.get(a(0));
      if (known) return Number(known.repeats);
      const interval = await host.send(a(0), "timeInterval");
      return Number(typeof interval === "bigint" && doubleFromBigInt(interval) > 0);
    },
    _CFRunLoopTimerGetOrder: (a) => record(a)?.order ?? 0,
    _CFRunLoopTimerGetContext: (a) => {
      const words = record(a)?.context ?? [];
      for (let index = 0; index < CONTEXT_WORDS; index++)
        host.write(a(Argument.Second) + index * Int32Array.BYTES_PER_ELEMENT, words[index] ?? 0);
    },
    _CFRunLoopTimerGetTolerance: (a) => doubleBits(state.targets.get(a(0))?.tolerance ?? 0),
    _CFRunLoopTimerSetTolerance: (a) => {
      const entry = state.targets.get(a(0));
      if (entry)
        entry.tolerance = Math.max(doubleFromBits(a(Argument.Second), a(Argument.Third)), 0);
    },
    _CFRunLoopTimerGetNextFireDate: async (a) => {
      const date = tools.pointer(await host.send(a(0), "fireDate"));
      return doubleBits(date ? await tools.absolute(date) : 0);
    },
    _CFRunLoopTimerSetNextFireDate: async (a) => {
      await host.send(a(0), "setFireDate:", [
        await tools.date(doubleFromBits(a(Argument.Second), a(Argument.Third))),
      ]);
    },
  };
}
