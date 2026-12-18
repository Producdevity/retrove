import { Argument } from "../objc/host";
import type { RunLoopSources } from "./run-loop-sources";

type Arguments = (index: number) => number;

/** Object creation the run loop queries need and the sources cannot do themselves. */
export interface RunLoopQueries {
  /** A retained NSArray of mode names. */
  copyModes(names: string[]): Promise<number>;
  copyCurrentMode(loop: number): Promise<number>;
}

export function runLoopSourceFunctions(
  sources: RunLoopSources,
  currentThread: () => number,
  queries: RunLoopQueries,
): Record<string, (args: Arguments) => unknown> {
  return {
    _CFRunLoopCopyAllModes: (a) => queries.copyModes(sources.modes(a(Argument.First))),
    _CFRunLoopCopyCurrentMode: (a) => queries.copyCurrentMode(a(Argument.First)),
    _CFRunLoopContainsSource: (a) =>
      Number(
        sources.contains(
          a(Argument.First),
          a(Argument.Second),
          sources.modeName(a(Argument.Third)),
        ),
      ),
    _CFRunLoopIsWaiting: () => 0,
    _CFRunLoopSourceCreate: (a) => sources.create(a(Argument.Second), a(Argument.Third)),
    _CFRunLoopSourceSignal: (a) => {
      sources.signal(a(Argument.First));
    },
    _CFRunLoopSourceIsSignalled: (a) => sources.isSignaled(a(Argument.First)),
    _CFRunLoopSourceInvalidate: (a) => sources.invalidate(a(Argument.First)),
    _CFRunLoopAddSource: (a) =>
      sources.add(a(Argument.First), a(Argument.Second), a(Argument.Third)),
    _CFRunLoopRemoveSource: (a) =>
      sources.remove(a(Argument.First), a(Argument.Second), a(Argument.Third)),
    _CFRunLoopAddTimer: (a) =>
      sources.addTimer(a(Argument.First), a(Argument.Second), a(Argument.Third)),
    _CFRunLoopRemoveTimer: (a) => sources.removeTimer(a(Argument.Second)),
    _CFRunLoopStop: (a) => {
      sources.stop(a(Argument.First));
    },
    _CFRunLoopWakeUp: (a) => {
      sources.wake(a(Argument.First));
    },
    _CFRunLoopRunInMode: (a) => sources.runInMode(currentThread(), a),
    _CFRunLoopRun: () => sources.runDefault(currentThread()),
  };
}
