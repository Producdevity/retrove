import type { LoopSources } from "../foundation/loop-sources";
import { RunLoopMode } from "../foundation/ports";
import type { RunLoop } from "../foundation/runloop";
import type { NestedUI } from "./application-main";
import { MAIN_THREAD } from "./object-ownership";

const TIMER_MODES = new Set<string>([RunLoopMode.Default, RunLoopMode.Common]);

interface TurnParts {
  readonly scheduler: RunLoop;
  readonly sources: LoopSources;
  readonly threadId: () => number;
}
/** What a run of a loop has to do besides its ports and CFRunLoopSources. */
export interface RunLoopTurns {
  /** Whether anything was delivered, and whether UIKit had a turn. Timers count as neither. */
  poll(loop: number, mode: string): Promise<{ delivered: boolean; refreshed: boolean }>;
  pending(loop: number, mode: string): boolean;
  /** Whether the loop has something to wait for. */
  alive(loop: number, mode: string): boolean;
}
export function runLoopTurns(
  { scheduler, sources, threadId }: TurnParts,
  nestedUI: NestedUI,
): RunLoopTurns {
  const onMain = () => threadId() === MAIN_THREAD;
  return {
    async poll(loop, mode) {
      const delivered = await scheduler.pollThread(threadId(), mode);
      let refreshed = false;
      if (TIMER_MODES.has(mode)) {
        if (onMain()) refreshed = await nestedUI.pump();
        else await scheduler.pumpLoop(loop);
      }
      return { delivered: (await sources.pump(loop, mode)) || delivered, refreshed };
    },
    pending(loop, mode) {
      if (scheduler.hasThreadSource(threadId(), mode) || sources.ready(loop, mode)) return true;
      if (!TIMER_MODES.has(mode)) return false;
      return onMain() ? nestedUI.ready() : scheduler.nextDue(loop) <= performance.now();
    },
    alive(loop, mode) {
      if (sources.waiting(loop, mode)) return true;
      if (!TIMER_MODES.has(mode)) return false;
      return (onMain() && nestedUI.started()) || scheduler.nextDue(loop) < Infinity;
    },
  };
}
