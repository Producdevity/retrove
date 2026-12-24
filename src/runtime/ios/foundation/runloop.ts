import type { Eventually } from "../libc/files/eventually";
import { inOrder, unsettled, type Pump } from "../runtime/in-order";
import { RunLoopMode } from "./ports";
import { ViewAnimations } from "./run-loop-animations";
import type { RunLoopHost } from "./run-loop-host";
import { SelectorQueue } from "./run-loop-perform";
import { RunLoopTimers } from "./run-loop-timers";

export interface RunLoop {
  readonly timers: RunLoopTimers;
  later(run: () => Promise<void> | void): void;
  /** Runs a task on the main run loop after a time, unless the function it returns is called. */
  delay(milliseconds: number, run: () => Promise<void>): () => void;
  pollThread(id: number, loop: number, mode: string): Eventually<boolean>;
  hasThreadSource(id: number, loop: number, mode: string): boolean;
  pending(): number;
  /** One pass over the main run loop: its timers, delayed performs and view animations. */
  pump(): Promise<void> | undefined;
  /** Moves the view animations of the main run loop on. */
  animate(): Promise<void> | undefined;
  /**
   * Fires the due timers and performs of one mode; true when one of the performs was left by another
   * thread or a framework, which counts as a source.
   */
  pumpLoop(loop: number, mode: string): Eventually<boolean>;
  /** The performance.now() time the mode next has a timer or perform; Infinity without one. */
  nextDue(loop: number, mode: string): number;
  /** Whether a timer or perform keeps the loop alive in this mode. */
  waiting(loop: number, mode: string): boolean;
  /** Releases the timers and performs left for a thread that has ended. */
  forget(thread: number, loop: number | undefined): Promise<void>;
}

const MAIN_THREAD = 1;

export function foundationRunLoop(host: RunLoopHost): RunLoop {
  const timers = new RunLoopTimers(host);
  const selectors = new SelectorQueue(host);
  const animations = new ViewAnimations(host);
  const animate = () => animations.pumpDue(performance.now());
  const mainLoop = () => host.runLoop(MAIN_THREAD);
  const pumps: readonly Pump<number>[] = [
    (now) => unsettled(selectors.pumpDue(now, mainLoop(), RunLoopMode.Default)),
    (now) => animations.pumpDue(now),
    (now) => timers.fireDue(now, mainLoop(), RunLoopMode.Default),
  ];
  const fire = (now: number, loop: number, mode: string, delivered: boolean) => {
    const fired = timers.fireDue(now, loop, mode);
    return fired ? fired.then(() => delivered) : delivered;
  };
  return {
    timers,
    later: (run) => {
      selectors.calls.push({ run, at: 0 });
    },
    delay: (milliseconds, run) => {
      const { calls } = selectors,
        call = { run, at: performance.now() + milliseconds, delayed: true };
      calls.push(call);
      return () => {
        const index = calls.indexOf(call);
        if (index >= 0) calls.splice(index, 1);
      };
    },
    pollThread: (id, loop, mode) => selectors.pollThread(id, loop, mode),
    hasThreadSource: (id, loop, mode) => selectors.hasThreadSource(id, loop, mode),
    pending: () => timers.pending + selectors.calls.length + animations.pending,
    pump: () => inOrder(pumps, performance.now()),
    animate,
    pumpLoop(loop, mode) {
      const start = performance.now(),
        delivered = selectors.pumpDue(start, loop, mode);
      return delivered instanceof Promise
        ? delivered.then((source) => fire(start, loop, mode, source))
        : fire(start, loop, mode, delivered);
    },
    nextDue: (loop, mode) => Math.min(selectors.nextDue(loop, mode), timers.nextDue(loop, mode)),
    waiting: (loop, mode) => timers.has(loop, mode) || selectors.nextDue(loop, mode) < Infinity,
    async forget(thread, loop) {
      await selectors.forget(thread, loop);
      if (loop !== undefined) await timers.forget(loop);
    },
  };
}
