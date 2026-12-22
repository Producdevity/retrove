import { doubleBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import type { RunLoopObservers } from "./run-loop-observers";
import { OBSERVER_CONTEXT_WORDS } from "./run-loop-observers";
import type { RunLoopModes } from "./run-loop-modes";
import type { RunLoopSources } from "./run-loop-sources";
import type { RunLoopTimers } from "./run-loop-timers";
import { WORD_BYTES } from "../abi/scalars";

type Arguments = (index: number) => number;
/** CFRunLoopObserverCreate arguments after the allocator, activities, repeats and order. */
const Create = { Callout: 4, Context: 5 } as const;
const WithHandler = { Block: 4 } as const;

export interface ObserverFunctionParts {
  readonly sources: RunLoopSources;
  readonly observers: RunLoopObservers;
  readonly timers: RunLoopTimers;
  readonly commonModes: RunLoopModes;
  readonly write: (address: number, value: number) => void;
  /** Whether an allocator argument is kCFAllocatorNull, which can never allocate an object. */
  readonly denied: (allocator: number) => boolean;
}

/** CFRunLoopObserver, run loop blocks, common modes and timer queries. */
export function runLoopObserverFunctions(
  parts: ObserverFunctionParts,
): Record<string, (args: Arguments) => unknown> {
  const { sources, observers, timers, commonModes, write, denied } = parts;
  const observer = (a: Arguments) => observers.get(a(Argument.First));
  const context = (words: readonly number[], target: number) => {
    for (let index = 0; index < OBSERVER_CONTEXT_WORDS; index++)
      write(target + index * WORD_BYTES, words[index] ?? 0);
  };
  return {
    _CFRunLoopObserverCreate: async (a) => {
      if (!a(Create.Callout) || denied(a(0))) return 0;
      return observers.create({
        activities: a(Argument.Second),
        repeats: Boolean(a(Argument.Third)),
        order: a(Argument.Fourth) | 0,
        callout: a(Create.Callout),
        block: 0,
        context: await observers.copyContext(a(Create.Context)),
      });
    },
    _CFRunLoopObserverCreateWithHandler: async (a) => {
      if (!a(WithHandler.Block) || denied(a(0))) return 0;
      return observers.create({
        activities: a(Argument.Second),
        repeats: Boolean(a(Argument.Third)),
        order: a(Argument.Fourth) | 0,
        callout: 0,
        block: await observers.copyBlock(a(WithHandler.Block)),
        context: [],
      });
    },
    _CFRunLoopObserverGetActivities: (a) => observer(a)?.activities ?? 0,
    _CFRunLoopObserverGetOrder: (a) => observer(a)?.order ?? 0,
    _CFRunLoopObserverDoesRepeat: (a) => Number(observer(a)?.repeats ?? false),
    _CFRunLoopObserverIsValid: (a) => Number(observer(a)?.valid ?? false),
    _CFRunLoopObserverGetContext: (a) => context(observer(a)?.context ?? [], a(Argument.Second)),
    _CFRunLoopObserverInvalidate: (a) => observers.invalidate(a(Argument.First)),
    _CFRunLoopAddObserver: (a) => {
      observers.add(a(Argument.First), a(Argument.Second), a(Argument.Third));
    },
    _CFRunLoopRemoveObserver: (a) =>
      observers.remove(a(Argument.First), a(Argument.Second), a(Argument.Third)),
    _CFRunLoopContainsObserver: (a) =>
      Number(
        observers.contains(
          a(Argument.First),
          a(Argument.Second),
          sources.modeName(a(Argument.Third)),
        ),
      ),
    _CFRunLoopAddCommonMode: async (a) => {
      const loop = a(Argument.First),
        mode = sources.modeName(a(Argument.Second));
      if (!commonModes.add(loop, mode)) return;
      await sources.registerCommonMode(loop, mode);
      observers.registerCommonMode(loop, mode);
      timers.registerCommonMode(loop, mode);
    },
    _CFRunLoopPerformBlock: (a) =>
      observers.queue(a(Argument.First), a(Argument.Second), a(Argument.Third)),
    _CFRunLoopAddTimer: (a) =>
      timers.add(a(Argument.First), a(Argument.Second), sources.modeName(a(Argument.Third))),
    _CFRunLoopRemoveTimer: (a) =>
      timers.remove(a(Argument.First), a(Argument.Second), sources.modeName(a(Argument.Third))),
    _CFRunLoopContainsTimer: (a) =>
      Number(
        timers.contains(a(Argument.First), a(Argument.Second), sources.modeName(a(Argument.Third))),
      ),
    _CFRunLoopGetNextTimerFireDate: (a) =>
      doubleBits(timers.nextFireDate(a(Argument.First), sources.modeName(a(Argument.Second)))),
  };
}
