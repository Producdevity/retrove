import { WORD_BYTES } from "../abi/scalars";
import { Argument } from "../objc/host";
import type { RunLoopObservers } from "./run-loop-observers";
import type { RunLoopRuns } from "./run-loop-runs";
import type { RunLoopSources } from "./run-loop-sources";

type Arguments = (index: number) => number;

/** Object creation the run loop queries need and the sources cannot do themselves. */
export interface RunLoopQueries {
  /** A retained NSArray of mode names. */
  copyModes(names: string[]): Promise<number>;
  copyCurrentMode(loop: number): Promise<number>;
}

export interface RunLoopParts {
  readonly sources: RunLoopSources;
  readonly observers: RunLoopObservers;
  readonly runs: RunLoopRuns;
}
export function runLoopSourceFunctions(
  { sources, observers, runs }: RunLoopParts,
  currentThread: () => number,
  queries: RunLoopQueries,
  write: (address: number, value: number) => void,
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
    _CFRunLoopIsWaiting: (a) => Number(observers.isWaiting(a(Argument.First))),
    _CFRunLoopSourceGetOrder: (a) => sources.order(a(Argument.First)),
    _CFRunLoopSourceIsValid: (a) => Number(sources.isValid(a(Argument.First))),
    _CFRunLoopSourceGetContext: (a) => {
      const words = sources.context(a(Argument.First));
      words.forEach((word, index) => write(a(Argument.Second) + index * WORD_BYTES, word));
    },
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
    _CFRunLoopStop: (a) => {
      runs.stop(a(Argument.First));
    },
    _CFRunLoopWakeUp: (a) => {
      runs.wake(a(Argument.First));
    },
    _CFRunLoopRunInMode: (a) => runs.runInMode(currentThread(), a),
    _CFRunLoopRun: () => runs.runDefault(currentThread()),
  };
}
