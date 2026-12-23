import type { LoopSources } from "../foundation/loop-sources";
import { RunLoopMode, type PortRunLoops } from "../foundation/ports";
import type { RunLoopModes } from "../foundation/run-loop-modes";
import type { RunLoopWork } from "../foundation/run-loop-runs";
import type { RunLoop } from "../foundation/runloop";
import type { DisplayLinks } from "./display-links";
import type { MainQueue } from "./main-queue";
import type { NestedUI } from "./nested-ui";
import { MAIN_THREAD } from "./object-ownership";

/** The modes the main queue and UIKit's sources are in. */
const COMMON: ReadonlySet<string> = new Set([RunLoopMode.Common]);

interface TurnParts {
  readonly scheduler: Pick<
    RunLoop,
    "pollThread" | "hasThreadSource" | "pumpLoop" | "nextDue" | "waiting"
  >;
  readonly sources: LoopSources;
  readonly ports: Pick<PortRunLoops, "hasPort">;
  readonly commonModes: RunLoopModes;
  readonly mainQueue: Pick<MainQueue, "drain" | "pending">;
  readonly links: Pick<DisplayLinks, "fireLinks" | "linksDue" | "hasLinks">;
  readonly nestedUI: NestedUI;
  readonly threadId: () => number;
}
/** The work of a run loop besides CFRunLoopSources: timers, performs, ports and, on the main thread, UIKit. */
export function runLoopTurns(parts: TurnParts): RunLoopWork {
  const { scheduler, sources, ports, commonModes, mainQueue, links, nestedUI, threadId } = parts;
  const onMain = () => threadId() === MAIN_THREAD;
  const hasUI = (loop: number, mode: string) => onMain() && commonModes.covers(loop, COMMON, mode);
  const hasLinks = (mode: string) => onMain() && nestedUI.displays() && links.hasLinks(mode);
  return {
    async poll(loop, mode) {
      const polled = await scheduler.pollThread(threadId(), loop, mode);
      const performed = await scheduler.pumpLoop(loop, mode);
      const main = hasUI(loop, mode),
        queued = main && (await mainQueue.drain()),
        refreshed = main && (await nestedUI.pump());
      const drawn = hasLinks(mode) && (await links.fireLinks(performance.now(), mode));
      const delivered = await sources.pump(loop, mode);
      return { delivered: delivered || polled || performed || queued || drawn, refreshed };
    },
    pending(loop, mode) {
      const now = performance.now();
      return (
        scheduler.hasThreadSource(threadId(), loop, mode) ||
        sources.ready(loop, mode) ||
        scheduler.nextDue(loop, mode) <= now ||
        (hasLinks(mode) && links.linksDue(now, mode)) ||
        (hasUI(loop, mode) && (nestedUI.ready() || mainQueue.pending()))
      );
    },
    alive(loop, mode) {
      return (
        ports.hasPort(loop, mode) ||
        sources.waiting(loop, mode) ||
        scheduler.waiting(loop, mode) ||
        scheduler.hasThreadSource(threadId(), loop, mode) ||
        hasLinks(mode) ||
        (hasUI(loop, mode) && (nestedUI.started() || mainQueue.pending()))
      );
    },
    pooled: (loop, mode) => hasUI(loop, mode) && nestedUI.started(),
  };
}
