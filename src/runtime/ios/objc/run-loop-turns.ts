import { pumpAll, type LoopPump, type LoopSources } from "../foundation/loop-sources";
import { RunLoopMode, type PortRunLoops } from "../foundation/ports";
import type { RunLoopModes } from "../foundation/run-loop-modes";
import { Polled, type RunLoopWork } from "../foundation/run-loop-runs";
import type { RunLoop } from "../foundation/runloop";
import type { Eventually } from "../libc/files/eventually";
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
  /** Commits what the thread changed on layers outside any transaction. */
  readonly commitChanges: () => Promise<void> | undefined;
}
/** The work of a run loop besides CFRunLoopSources: timers, performs, ports and, on the main thread, UIKit. */
export function runLoopTurns(parts: TurnParts): RunLoopWork {
  const { scheduler, sources, ports, commonModes, mainQueue, links, nestedUI, threadId } = parts,
    { commitChanges } = parts;
  const onMain = () => threadId() === MAIN_THREAD;
  const hasUI = (loop: number, mode: string) => onMain() && commonModes.covers(loop, COMMON, mode);
  const hasLinks = (mode: string) => onMain() && nestedUI.displays() && links.hasLinks(mode);
  const queued: readonly LoopPump[] = [
    (loop, mode) => scheduler.pollThread(threadId(), loop, mode),
    (loop, mode) => scheduler.pumpLoop(loop, mode),
    (loop, mode) => hasUI(loop, mode) && mainQueue.drain(),
  ];
  const drawn: readonly LoopPump[] = [
    (_, mode) => hasLinks(mode) && links.fireLinks(performance.now(), mode),
    (loop, mode) => sources.pump(loop, mode),
  ];
  const commit = (polled: number): Eventually<number> => {
    const pending = commitChanges();
    return pending ? pending.then(() => polled) : polled;
  };
  const draw = (loop: number, mode: string, polled: number): Eventually<number> => {
    const second = pumpAll(drawn, loop, mode);
    return second instanceof Promise
      ? second.then((source) => commit(source ? polled | Polled.Source : polled))
      : commit(second ? polled | Polled.Source : polled);
  };
  const refresh = (loop: number, mode: string, first: boolean): Eventually<number> => {
    const refreshed = hasUI(loop, mode) && nestedUI.pump(),
      polled = first ? Polled.Source : 0;
    return refreshed instanceof Promise
      ? refreshed.then((drew) => draw(loop, mode, drew ? polled | Polled.Refresh : polled))
      : draw(loop, mode, refreshed ? polled | Polled.Refresh : polled);
  };
  return {
    poll(loop, mode) {
      const first = pumpAll(queued, loop, mode);
      return first instanceof Promise
        ? first.then((source) => refresh(loop, mode, source))
        : refresh(loop, mode, first);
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
    nextDue: (loop, mode) => scheduler.nextDue(loop, mode),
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
