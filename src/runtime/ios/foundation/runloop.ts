import { RunLoopMode } from "./ports";
import { ViewAnimations } from "./run-loop-animations";
import type { RunLoopHost } from "./run-loop-host";
import { SelectorQueue } from "./run-loop-perform";
import { RunLoopTimers } from "./run-loop-timers";

export interface RunLoop {
  readonly timers: RunLoopTimers;
  later(run: () => Promise<void> | void): void;
  pollThread(id: number, loop: number, mode: string): Promise<boolean>;
  hasThreadSource(id: number, loop: number, mode: string): boolean;
  pending(): number;
  /** One pass over the main run loop: its timers, delayed performs and view animations. */
  pump(): Promise<void>;
  /** Moves the view animations of the main run loop on. */
  animate(): Promise<void>;
  /**
   * Fires the due timers and performs of one mode; true when another thread had left one of the
   * performs, which counts as a source.
   */
  pumpLoop(loop: number, mode: string): Promise<boolean>;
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
  return {
    timers,
    later: (run) => {
      selectors.calls.push({ run, at: 0 });
    },
    pollThread: (id, loop, mode) => selectors.pollThread(id, loop, mode),
    hasThreadSource: (id, loop, mode) => selectors.hasThreadSource(id, loop, mode),
    pending: () => timers.pending + selectors.calls.length + animations.pending,
    async pump() {
      const now = performance.now(),
        loop = host.runLoop(MAIN_THREAD);
      await selectors.pumpDue(now, loop, RunLoopMode.Default);
      await animations.pumpDue(now);
      await timers.fireDue(now, loop, RunLoopMode.Default);
    },
    animate,
    async pumpLoop(loop, mode) {
      const now = performance.now();
      const delivered = await selectors.pumpDue(now, loop, mode);
      await timers.fireDue(now, loop, mode);
      return delivered;
    },
    nextDue: (loop, mode) => Math.min(selectors.nextDue(loop, mode), timers.nextDue(loop, mode)),
    waiting: (loop, mode) => timers.has(loop, mode) || selectors.nextDue(loop, mode) < Infinity,
    async forget(thread, loop) {
      await selectors.forget(thread, loop);
      if (loop !== undefined) await timers.forget(loop);
    },
  };
}
