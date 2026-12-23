import type { LoopSource } from "../foundation/loop-sources";
import { RunLoopMode } from "../foundation/ports";
import type { DisplayLinks } from "./display-links";
import { MAIN_THREAD } from "./object-ownership";

/** Callbacks that a framework makes on the main thread, as performSelectorOnMainThread: does. */
export interface MainLoopEvents {
  /** Whether there is a callback to make now. */
  ready(): boolean;
  /** Makes the callbacks. One that runs the loop again gets the next ones there. */
  pump(): Promise<void> | undefined;
  /** Whether something goes on that will end in a callback. */
  pending?(): boolean;
}
/** Which run loop and modes registered callbacks belong to; a loop of zero is the main one. */
export type LoopPlace = (
  registered: { readonly loop: number; readonly modes: ReadonlySet<string> },
  loop: number,
  mode: string,
) => boolean;

const COMMON = { loop: 0, modes: new Set([RunLoopMode.Common]) } as const;

export function loopPlace({
  knownRunLoop,
  commonModes,
}: Pick<DisplayLinks, "knownRunLoop" | "commonModes">): LoopPlace {
  return (registered, loop, mode) =>
    (registered.loop || knownRunLoop(MAIN_THREAD)) === loop &&
    commonModes.covers(loop, registered.modes, mode);
}
/** Makes the callbacks in every run of the main loop in one of its common modes. */
export function mainLoopSource(events: MainLoopEvents, belongs: LoopPlace): LoopSource {
  const ready = (loop: number, mode: string) => events.ready() && belongs(COMMON, loop, mode),
    pending = () => events.ready() || !!events.pending?.();
  return {
    ready,
    pump(loop, mode) {
      if (!ready(loop, mode)) return false;
      const pumping = events.pump();
      return pumping ? pumping.then(() => true) : true;
    },
    waiting: (loop, mode) => pending() && belongs(COMMON, loop, mode),
    pending: () => Number(pending()),
  };
}
