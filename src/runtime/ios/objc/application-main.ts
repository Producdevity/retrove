import { inOrder, unsettled, type Pump } from "../runtime/in-order";
import { nextTask } from "../../cpu/worker/next-task";
import {
  DISPLAY_INTERVAL_MS,
  displayRefreshes,
  workerSliceMs,
} from "../uikit/application/display-refresh";
import { idleUntil } from "../uikit/application/idle-turns";
import type { ApplicationClosing } from "../uikit/application/closing";
import { launchApplication } from "../uikit/application/launch";
import type { Application } from "./application";
import type { ObjcCore } from "./core";
import { responds } from "./core";
import type { DisplayLinks } from "./display-links";
import type { VisibilitySource } from "../uikit/application/display-refresh";
import type { FoundationFrameworks } from "./foundation-frameworks";
import type { GuestArguments } from "./host";
import { RunLoopMode } from "../foundation/ports";
import { RunLoopActivity } from "../foundation/run-loop-observers";
import { MAIN_THREAD } from "./object-ownership";
import type { RunLoopServices } from "./run-loop-services";

const LOOP_TOKEN_BYTES = 4;
const MainArgument = { Principal: 2, Delegate: 3 } as const;
export interface MainLoopParts {
  readonly core: ObjcCore;
  readonly application: Application;
  readonly frameworks: FoundationFrameworks;
  readonly displays: DisplayLinks;
  readonly runLoop: RunLoopServices;
}
function hasEventSource({ core, frameworks, displays, runLoop }: MainLoopParts): boolean {
  const { input, foundation: objects } = frameworks;
  return (
    input.hasWindow() ||
    input.hasAlerts() ||
    !!core.guest.threads?.running?.() ||
    runLoop.mainQueue.pending() ||
    !!runLoop.scheduler.pending() ||
    !!objects.pending() ||
    runLoop.runLoopSources.has(displays.getRunLoop(MAIN_THREAD), RunLoopMode.Default) ||
    displays.hasLinks()
  );
}
/** What makes one turn of the UIKit event loop at a display refresh. */
function loopTurns(parts: MainLoopParts): (refresh: number) => Promise<void> | undefined {
  const { core, application, frameworks, displays, runLoop } = parts;
  const { lifecycle } = application;
  const { input, foundation } = frameworks;
  const { runLoopObservers: observers } = runLoop;
  const loop = displays.getRunLoop(MAIN_THREAD),
    mode = RunLoopMode.Default;
  const pumps: readonly Pump<number>[] = [
    () => (observers.isWaiting(loop) ? observers.afterWaiting(loop, mode) : undefined),
    () => lifecycle.pump(),
    () => unsettled(runLoop.mainQueue.drainOperations()),
    () => unsettled(foundation.loopSources.pump(loop, mode)),
    () => observers.notify(loop, mode, RunLoopActivity.BeforeTimers),
    () => runLoop.scheduler.pump(),
    () => observers.notify(loop, mode, RunLoopActivity.BeforeSources),
    () => observers.performBlocks(loop, mode),
    () => unsettled(runLoop.runLoopSources.perform(loop, mode)),
    () => (lifecycle.active ? application.notifications.pump() : undefined),
    () => input.pumpAlerts(),
    () => (lifecycle.active ? input.pump() : undefined),
    () => core.late.bindings.motion?.(lifecycle.active),
    () => core.late.bindings.controllers?.pump(lifecycle.active),
    (refresh) => (lifecycle.active ? unsettled(displays.fireLinks(refresh, mode)) : undefined),
    () => observers.beforeWaiting(loop, mode),
    (refresh) => core.platform.service(workerSliceMs(refresh, performance.now()), true),
  ];
  return (refresh) => inOrder(pumps, refresh);
}
/**
 * Whether a timer came due while the turn begun at `last` ran past the next refresh. It fires at
 * once then, as on a device: a game that sleeps in its timer to keep 30 frames a second would
 * otherwise wait for one refresh more each time and reach 20.
 */
function timerOverdue(
  { application, displays, runLoop }: MainLoopParts,
  last: number,
  visibility: VisibilitySource | undefined,
): boolean {
  const now = performance.now();
  return (
    now - last > DISPLAY_INTERVAL_MS &&
    application.lifecycle.active &&
    !visibility?.hidden &&
    !displays.hasLinks(RunLoopMode.Default) &&
    runLoop.scheduler.nextDue(displays.getRunLoop(MAIN_THREAD), RunLoopMode.Default) <= now
  );
}
async function launch(
  parts: MainLoopParts,
  visibility: VisibilitySource,
  principal: string | null,
  delegate: string | null,
): Promise<void> {
  const { core, application, frameworks } = parts;
  const { registry, ownership, messenger, late, options, memory } = core;
  await launchApplication(
    {
      resolveClass: (name) => registry.names.get(name),
      isApplicationClass: (cls) => registry.subclass(cls, registry.names.get("UIApplication") ?? 0),
      currentApplication: () => application.state.application,
      setApplication: (pointer) => {
        application.state.application = pointer;
      },
      responds: (pointer, name) => responds(core, pointer, name),
      send: messenger.send,
      pushPool: () => ownership.poolPush(),
      popPool: ownership.poolPop,
      loadMainNib: (app) => late.nibs().main(app),
      loadMainStoryboard: (app) => frameworks.input.launchStoryboard(app),
      connectInput: () => frameworks.input.connect(),
      launched: () => application.lifecycle.launched(),
      activate: () => application.lifecycle.start(visibility),
      phase: options.onLifecycle,
    },
    principal,
    delegate,
  );
  options.onLifecycle("UIKit event loop", {
    keyWindow: frameworks.input.hasWindow(),
    displayLinks: parts.displays.displays.size,
    scene: frameworks.input.scene(
      (pointer) => registry.classes.get(memory.read(pointer))?.name ?? "unknown",
    ),
  });
}
async function leave(
  { core: { ownership }, application, displays, runLoop }: MainLoopParts,
  closing: ApplicationClosing,
  token: number,
): Promise<void> {
  ownership.poolPush(token);
  try {
    await runLoop.runLoopObservers.exit(displays.getRunLoop(MAIN_THREAD), RunLoopMode.Default);
    await application.lifecycle.leave();
  } finally {
    await ownership.poolPop(token, true);
  }
  closing.finish();
}
/** UIApplicationMain: launches the app, then runs the UIKit event loop while it has event sources. */
export function applicationMain(parts: MainLoopParts): (args: GuestArguments) => Promise<never> {
  const { core, application, frameworks } = parts;
  const { ownership, strings, memory, guest, platform, options } = core;
  const visibility = options.mediaHost?.ownerDocument ?? globalThis.document;
  return async (args) => {
    const principal = args(MainArgument.Principal)
        ? strings.text(args(MainArgument.Principal))
        : null,
      delegate = args(MainArgument.Delegate) ? strings.text(args(MainArgument.Delegate)) : null;
    const refreshes = displayRefreshes(platform.signal, visibility);
    let loopToken = 0,
      ended = () => {};
    try {
      application.awake.start();
      core.late.bindings.controllers?.start();
      await launch(parts, visibility, principal, delegate);
      // The loop turns many times per frame; one guest token serves every turn's pool.
      loopToken = memory.zero(LOOP_TOKEN_BYTES);
      options.closing?.listen();
      const { runLoopObservers: observers, runs } = parts.runLoop;
      const loop = parts.displays.getRunLoop(MAIN_THREAD);
      ended = runs.application(loop, MAIN_THREAD);
      await observers.entry(loop, RunLoopMode.Default);
      const turn = loopTurns(parts);
      let time = performance.now();
      while (hasEventSource(parts)) {
        if (options.closing?.requested) await leave(parts, options.closing, loopToken);
        const changing = application.lifecycle.pump();
        if (changing) await changing;
        if (timerOverdue(parts, time, visibility)) {
          platform.signal?.throwIfAborted();
          await (guest.threads ? guest.threads.idle(nextTask()) : nextTask());
          time = performance.now();
        } else {
          const refresh = refreshes.next();
          time = await (guest.threads
            ? idleUntil(refresh, time, guest.threads, (ms) => platform.service(ms, false))
            : refresh);
        }
        ownership.poolPush(loopToken);
        try {
          const turning = turn(time);
          if (turning) await turning;
        } finally {
          const popping = ownership.poolDrain(loopToken, true);
          if (popping) await popping;
        }
      }
      await observers.exit(loop, RunLoopMode.Default);
    } finally {
      ended();
      refreshes.close();
      guest.heap.free(loopToken);
      application.awake.close();
      application.lifecycle.close();
      frameworks.input.disconnect();
      core.late.bindings.controllers?.close();
    }
    throw new Error(
      "UIApplication launched without a supported event source (key window or CADisplayLink)",
    );
  };
}
