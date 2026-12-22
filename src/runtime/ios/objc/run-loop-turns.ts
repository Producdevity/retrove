import type { LoopSources } from "../foundation/loop-sources";
import { RunLoopMode } from "../foundation/ports";
import type { RunLoop } from "../foundation/runloop";
import type { NestedUI } from "./application-main";
import { MAIN_THREAD } from "./object-ownership";

/** The modes UIKit has its sources in. */
const UI_MODES = new Set<string>([RunLoopMode.Default, RunLoopMode.Common]);

interface TurnParts {
  readonly scheduler: Pick<
    RunLoop,
    "pollThread" | "hasThreadSource" | "pumpLoop" | "nextDue" | "waiting"
  >;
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
  const hasUI = (mode: string) => threadId() === MAIN_THREAD && UI_MODES.has(mode);
  return {
    async poll(loop, mode) {
      const polled = await scheduler.pollThread(threadId(), loop, mode);
      const performed = await scheduler.pumpLoop(loop, mode);
      const refreshed = hasUI(mode) && (await nestedUI.pump());
      return { delivered: (await sources.pump(loop, mode)) || polled || performed, refreshed };
    },
    pending(loop, mode) {
      return (
        scheduler.hasThreadSource(threadId(), loop, mode) ||
        sources.ready(loop, mode) ||
        scheduler.nextDue(loop, mode) <= performance.now() ||
        (hasUI(mode) && nestedUI.ready())
      );
    },
    alive(loop, mode) {
      return (
        sources.waiting(loop, mode) ||
        scheduler.waiting(loop, mode) ||
        (hasUI(mode) && nestedUI.started())
      );
    },
  };
}
