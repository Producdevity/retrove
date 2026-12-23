import { allocatorDenied } from "../foundation/core-foundation/allocator";
import { runDeadline } from "../foundation/ports";
import { modeName } from "../foundation/run-loop-modes";
import { runLoopObserverFunctions } from "../foundation/run-loop-observer-functions";
import { RunLoopObservers } from "../foundation/run-loop-observers";
import { RunLoopRuns } from "../foundation/run-loop-runs";
import {
  runLoopSourceFunctions,
  type RunLoopQueries,
} from "../foundation/run-loop-source-functions";
import { RunLoopSources } from "../foundation/run-loop-sources";
import type { RunLoop } from "../foundation/runloop";
import { isKind, standardHost, type ObjcCore } from "./core";
import type { DisplayLinks } from "./display-links";
import type { FoundationFrameworks } from "./foundation-frameworks";
import type { HostMethod } from "./host";
import { MainQueue } from "./main-queue";
import type { NestedUI } from "./nested-ui";
import { MAIN_THREAD } from "./object-ownership";
import { runLoopTurns } from "./run-loop-turns";

/** The run loops of all threads: their sources, observers and runs, and the main queue. */
export interface RunLoops {
  readonly runLoopSources: RunLoopSources;
  readonly runLoopObservers: RunLoopObservers;
  readonly runs: RunLoopRuns;
  readonly mainQueue: MainQueue;
}
/** The methods of NSRunLoop that run it. */
function installRuns(core: ObjcCore, runs: RunLoopRuns): void {
  const { registry, messenger, ownership, strings } = core;
  const method = (selector: string, implementation: HostMethod) =>
    registry.method("NSRunLoop", false, selector, implementation);
  const thread = ownership.threadId;
  method("run", (self) => runs.runUntil(thread(), self, async () => Infinity));
  method("runUntilDate:", (self, args) => {
    const date = args(0);
    return runs.runUntil(thread(), self, () => runDeadline(messenger.send, date));
  });
  method("runMode:beforeDate:", (self, args) => {
    const date = args(1);
    return runs.runBefore(thread(), self, modeName(strings, args(0)), () =>
      runDeadline(messenger.send, date),
    );
  });
  method("currentMode", (self) => {
    const mode = runs.mode(self);
    return mode === undefined ? 0 : strings.string(mode);
  });
}
/** CFRunLoopSource and the run loop functions CoreFoundation exports. */
export function installRunLoops(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
  displays: DisplayLinks,
  scheduler: RunLoop,
  nestedUI: NestedUI,
): RunLoops {
  const { memory, ownership, messenger, guest, late, strings, registry } = core;
  const { commonModes } = displays,
    { threadId } = ownership;
  const observers = new RunLoopObservers(
    {
      ...standardHost(core),
      read: memory.read,
      callGuest: guest.callGuest,
      blocks: () => late.dispatch(),
      modeNames: (modes) =>
        isKind(core, modes, "NSArray")
          ? frameworks.input.items(modes).map(strings.text)
          : [strings.text(modes)],
    },
    commonModes,
  );
  const mainQueue = new MainQueue(
    () => late.bindings.dispatch,
    () => frameworks.foundation,
  );
  const sources = new RunLoopSources({
    ...standardHost(core),
    commonModes,
    read: memory.read,
    callGuest: guest.callGuest,
  });
  const { ports, foundation: objects } = frameworks;
  const runs = new RunLoopRuns({
    work: runLoopTurns({
      ...{ scheduler, ports, commonModes, mainQueue, nestedUI, threadId },
      sources: objects.loopSources,
      links: displays,
      commitChanges: frameworks.input.commitChanges,
    }),
    ...{ sources, observers, text: strings.text },
    currentLoop: () => displays.getRunLoop(),
    poolPush: () => ownership.poolPush(),
    poolPop: (token) => ownership.poolDrain(token),
  });
  const queries: RunLoopQueries = {
    copyModes: async (names) => {
      const list = await messenger.send(registry.names.get("NSMutableArray") ?? 0, "array");
      if (typeof list !== "number") return 0;
      for (const name of names) await messenger.send(list, "addObject:", [strings.string(name)]);
      return ownership.retain(list);
    },
    copyCurrentMode: async (loop) => {
      const mode = await messenger.send(loop, "currentMode");
      return typeof mode === "number" && mode ? ownership.retain(mode) : 0;
    },
  };
  installRuns(core, runs);
  Object.assign(
    frameworks.cf.funcs,
    runLoopSourceFunctions({ sources, observers, runs }, threadId, queries, memory.write),
    runLoopObserverFunctions({
      sources,
      observers,
      timers: scheduler.timers,
      commonModes,
      write: memory.write,
      denied: (allocator) =>
        allocatorDenied({ isKind: (pointer, name) => isKind(core, pointer, name) }, allocator),
    }),
    { _CFRunLoopGetMain: () => displays.getRunLoop(MAIN_THREAD) },
  );
  return { runLoopSources: sources, runLoopObservers: observers, runs, mainQueue };
}
