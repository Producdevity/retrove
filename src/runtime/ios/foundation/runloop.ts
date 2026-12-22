import { ViewAnimations } from "./run-loop-animations";
import type { RunLoopHost } from "./run-loop-host";
import { SelectorQueue } from "./run-loop-perform";
import { RunLoopTimers } from "./run-loop-timers";

export interface RunLoop {
  later(run: () => Promise<void> | void): void;
  unscheduleTimer(pointer: number): Promise<void>;
  pollThread(id: number, mode: string): Promise<boolean>;
  hasThreadSource(id: number, mode: string): boolean;
  pending(): number;
  /** The performance.now() time a scheduled timer fires, or undefined when it is not scheduled. */
  timerDue(pointer: number): number | undefined;
  scheduledTimers(loop: number): number[];
  /** One pass over the main run loop: its timers, delayed performs and view animations. */
  pump(): Promise<void>;
  /** Fires the due timers and delayed performs of another thread's run loop. */
  pumpLoop(loop: number): Promise<void>;
  /** The performance.now() time `loop` next has a timer or perform; Infinity without one. */
  nextDue(loop: number): number;
}

const MAIN_THREAD = 1;

export function foundationRunLoop(host: RunLoopHost): RunLoop {
  const timers = new RunLoopTimers(host);
  const selectors = new SelectorQueue(host);
  const animations = new ViewAnimations(host);
  return {
    later: (run) => {
      selectors.calls.push({ run, at: 0 });
    },
    unscheduleTimer: (pointer) => timers.unschedule(pointer),
    pollThread: (id, mode) => selectors.pollThread(id, mode),
    hasThreadSource: (id, mode) => selectors.hasThreadSource(id, mode),
    timerDue: (pointer) => {
      const timer = timers.scheduled.get(pointer);
      return timer?.valid ? timer.at : undefined;
    },
    scheduledTimers: (loop) => timers.scheduledOn(loop),
    pending: () => timers.scheduled.size + selectors.calls.length + animations.pending,
    async pump() {
      const now = performance.now(),
        loop = host.runLoop(MAIN_THREAD);
      await selectors.pumpDue(now, loop);
      await animations.pumpDue(now);
      await timers.fireDue(now, loop);
    },
    async pumpLoop(loop) {
      const now = performance.now();
      await selectors.pumpDue(now, loop);
      await timers.fireDue(now, loop);
    },
    nextDue: (loop) => Math.min(selectors.nextDue(loop), timers.nextDue(loop)),
  };
}
