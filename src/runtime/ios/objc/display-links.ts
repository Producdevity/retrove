import { after, type Eventually } from "../libc/files/eventually";
import { doubleBits } from "../abi/scalars";
import { modeName, RunLoopModes } from "../foundation/run-loop-modes";
import { DISPLAY_INTERVAL_MS } from "../uikit/application/display-refresh";
import type { ObjcCore } from "./core";
import type { HostMethod } from "./host";
import { MAIN_THREAD } from "./object-ownership";

const DISPLAY_LINK = "CADisplayLink";
const MILLISECONDS_PER_SECOND = 1000;
/** A CADisplayLink: its target and action, and when it next fires in milliseconds. */
export interface DisplayLink {
  readonly target: number;
  readonly action: string;
  interval: number;
  next: number;
  timestamp: number;
  paused: boolean;
  /** The modes of the main run loop it is in, which holds a reference to it meanwhile. */
  readonly modes: Set<string>;
  /** Whether its action runs now; a run of the loop made there passes the link over. */
  firing: boolean;
}
export interface DisplayLinks {
  readonly displays: Map<number, DisplayLink>;
  readonly getRunLoop: (thread?: number) => number;
  /** The run loop of a thread that has asked for one. */
  readonly knownRunLoop: (thread: number) => number | undefined;
  readonly commonModes: RunLoopModes;
  /** Whether a display link is in the mode, or in any mode. */
  readonly hasLinks: (mode?: string) => boolean;
  /** Whether a link of the mode is to fire at the display refresh `time`. */
  readonly linksDue: (time: number, mode: string) => boolean;
  /** Fires the links that are due; true when there was one. */
  readonly fireLinks: (time: number, mode: string) => Eventually<boolean>;
}
/** Display links fire up to half a millisecond before their deadline. */
const FIRE_TOLERANCE_MS = 0.5;
type LinkTurns = Pick<DisplayLinks, "hasLinks" | "linksDue" | "fireLinks">;
/** What a turn of the main run loop does with the display links in its mode. */
function linkTurns(
  { messenger, ownership }: ObjcCore,
  displays: ReadonlyMap<number, DisplayLink>,
  commonModes: RunLoopModes,
  mainLoop: () => number,
): LinkTurns {
  const covers = (link: DisplayLink, mode: string) =>
    commonModes.covers(mainLoop(), link.modes, mode);
  const due = (link: DisplayLink, time: number, mode: string) =>
    !link.paused && !link.firing && time + FIRE_TOLERANCE_MS >= link.next && covers(link, mode);
  const linksDue = (time: number, mode: string): boolean => {
    if (!displays.size) return false;
    for (const link of displays.values()) if (due(link, time, mode)) return true;
    return false;
  };
  const fireAll = async (time: number, mode: string): Promise<boolean> => {
    let fired = false;
    for (const [pointer, link] of [...displays]) {
      // The method of one before may have invalidated it.
      if (displays.get(pointer) !== link || !due(link, time, mode)) continue;
      const period = link.interval * DISPLAY_INTERVAL_MS;
      link.next += (Math.floor((time + FIRE_TOLERANCE_MS - link.next) / period) + 1) * period;
      link.timestamp = time;
      link.firing = fired = true;
      // The method may invalidate the link, which lets go of both.
      const held = [ownership.retain(pointer), ownership.retain(link.target)];
      try {
        await messenger.send(link.target, link.action, [pointer]);
      } finally {
        link.firing = false;
        for (const object of held) await ownership.releaseNow(object);
      }
    }
    return fired;
  };
  return {
    hasLinks: (mode) => {
      if (!displays.size) return false;
      for (const link of displays.values())
        if (mode === undefined ? link.modes.size > 0 : covers(link, mode)) return true;
      return false;
    },
    linksDue,
    fireLinks: (time, mode) => linksDue(time, mode) && fireAll(time, mode),
  };
}
/** What lets go of a display link or its target, and waits for the deallocs that starts. */
function installEndings(
  { registry: { method }, ownership: { releaseNow }, root, strings }: ObjcCore,
  displays: Map<number, DisplayLink>,
  mainLoop: () => number,
): void {
  const releaseTarget = (self: number, link: DisplayLink): Promise<void> | undefined => {
    displays.delete(self);
    return releaseNow(link.target);
  };
  method(DISPLAY_LINK, false, "removeFromRunLoop:forMode:", (self, args) => {
    if (args(0) !== mainLoop()) return undefined;
    const { modes } = linkOf(displays, self),
      left = modes.delete(modeName(strings, args(1))) && !modes.size;
    return left ? releaseNow(self) : undefined;
  });
  method(DISPLAY_LINK, false, "invalidate", (self) => {
    const link = displays.get(self);
    return (
      link &&
      after(releaseTarget(self, link), () => (link.modes.size ? releaseNow(self) : undefined))
    );
  });
  method(DISPLAY_LINK, false, "dealloc", (self) => {
    const link = displays.get(self);
    return after(link && releaseTarget(self, link), () => root.dispose(self));
  });
}
function linkOf(displays: ReadonlyMap<number, DisplayLink>, self: number): DisplayLink {
  const link = displays.get(self);
  if (!link) throw new TypeError("Unknown CADisplayLink");
  return link;
}
/** NSRunLoop instances per thread and CADisplayLink on the main run loop at 60 Hz. */
export function installDisplayLinks(core: ObjcCore): DisplayLinks {
  const { registry, ownership, memory } = core;
  const { method } = registry;
  const runLoops = new Map<number, number>(),
    displays = new Map<number, DisplayLink>();
  function getRunLoop(thread = ownership.threadId()): number {
    let loop = runLoops.get(thread);
    if (loop === undefined)
      runLoops.set(thread, (loop = ownership.alloc(registry.names.get("NSRunLoop") ?? 0)));
    return loop;
  }
  const commonModes = new RunLoopModes();
  const mainLoop = () => getRunLoop(MAIN_THREAD),
    display = (self: number): DisplayLink => linkOf(displays, self);
  const seconds = (milliseconds: number) => doubleBits(milliseconds / MILLISECONDS_PER_SECOND);
  method("NSRunLoop", true, "mainRunLoop", mainLoop);
  method("NSRunLoop", true, "currentRunLoop", () => getRunLoop());
  const create: HostMethod = (_, args) => {
    const [target, action] = [args(0), args(1)];
    if (!target || !action) return 0;
    const self = ownership.alloc(registry.names.get(DISPLAY_LINK) ?? 0);
    displays.set(self, {
      target: ownership.retain(target),
      action: memory.cString(action),
      interval: 1,
      next: 0,
      timestamp: 0,
      paused: false,
      modes: new Set(),
      firing: false,
    });
    return ownership.autorelease(self);
  };
  method(DISPLAY_LINK, true, "displayLinkWithTarget:selector:", create);
  method("UIScreen", false, "displayLinkWithTarget:selector:", create);
  method(DISPLAY_LINK, false, "addToRunLoop:forMode:", (self, args) => {
    if (args(0) !== mainLoop()) throw new Error("Unsupported display link run loop");
    const link = display(self);
    if (!link.modes.size) {
      ownership.retain(self);
      link.next = performance.now() + DISPLAY_INTERVAL_MS * link.interval;
    }
    link.modes.add(modeName(core.strings, args(1)));
  });
  method(DISPLAY_LINK, false, "setFrameInterval:", (self, args) => {
    const link = display(self);
    link.interval = Math.max(1, args(0) | 0);
    link.next = performance.now() + DISPLAY_INTERVAL_MS * link.interval;
  });
  method(DISPLAY_LINK, false, "timestamp", (self) => seconds(display(self).timestamp));
  method(DISPLAY_LINK, false, "duration", () => seconds(DISPLAY_INTERVAL_MS));
  method(DISPLAY_LINK, false, "frameInterval", (self) => display(self).interval);
  method(DISPLAY_LINK, false, "setPaused:", (self, args) => {
    display(self).paused = Boolean(args(0));
  });
  method(DISPLAY_LINK, false, "isPaused", (self) => Number(display(self).paused));
  installEndings(core, displays, mainLoop);
  return {
    displays,
    getRunLoop,
    knownRunLoop: (thread) => runLoops.get(thread),
    commonModes,
    ...linkTurns(core, displays, commonModes, mainLoop),
  };
}
