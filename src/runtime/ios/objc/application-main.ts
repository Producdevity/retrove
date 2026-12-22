import {
  DISPLAY_INTERVAL_MS,
  nextDisplayRefresh,
  workerSliceMs,
} from "../uikit/application/display-refresh";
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

/** Display links fire up to half a millisecond before their deadline. */
const FIRE_TOLERANCE_MS = 0.5;
const NESTED_UI_REFRESHES = 0.5;
const LOOP_TOKEN_BYTES = 4;
const MainArgument = { Principal: 2, Delegate: 3 } as const;
export interface MainLoopParts {
  readonly core: ObjcCore;
  readonly application: Application;
  readonly frameworks: FoundationFrameworks;
  readonly displays: DisplayLinks;
  readonly runLoop: RunLoopServices;
}
/** UIKit's part in the runs a game makes of the main run loop itself. */
export interface NestedUI {
  /** Whether UIApplicationMain has started, which gives the main run loop its sources. */
  readonly started: () => boolean;
  /** Whether a display refresh has passed since the last pump. */
  readonly ready: () => boolean;
  /** Pumps animations, events and drawing at most twice per refresh; true when it did. */
  readonly pump: () => Promise<boolean>;
}
/**
 * Games that run their own loop with CFRunLoopRunInMode still get touches and UIKit drawing on the
 * main thread: both are sources in the default and common modes. Until the application is active
 * only animations move, but a refresh still counts as a turn, as launching has sources of its own.
 */
export function nestedUIPump(core: ObjcCore, application: Application): NestedUI {
  let nestedUIAt = -Infinity,
    nestedUIBusy = false;
  const started = () => application.state.application !== 0;
  const pump = async (): Promise<boolean> => {
    const now = performance.now();
    if (nestedUIBusy || !started() || now - nestedUIAt < DISPLAY_INTERVAL_MS * NESTED_UI_REFRESHES)
      return false;
    nestedUIAt = now;
    nestedUIBusy = true;
    try {
      await core.late.scheduler().animate();
      if (!application.lifecycle.active) return true;
      await core.late.input().pumpAlerts();
      await core.late.input().pump();
      await core.late.bindings.controllers?.pumpNested();
    } finally {
      nestedUIBusy = false;
    }
    return true;
  };
  return {
    started,
    ready: () =>
      started() && !nestedUIBusy && performance.now() - nestedUIAt >= DISPLAY_INTERVAL_MS,
    pump,
  };
}
function hasEventSource({ core, frameworks, displays, runLoop }: MainLoopParts): boolean {
  const { input, foundation: objects } = frameworks;
  return (
    input.hasWindow() ||
    input.hasAlerts() ||
    !!core.guest.threads?.running?.() ||
    !!core.late.bindings.dispatch?.hasPendingMain?.() ||
    !!runLoop.scheduler.pending() ||
    !!objects.pending() ||
    runLoop.audioPlayers.pending() ||
    [...displays.displays.values()].some((display) => display.scheduled)
  );
}
/** One turn of the UIKit event loop at the display refresh `time`. */
async function loopTurn(parts: MainLoopParts, time: number): Promise<void> {
  const { core, application, frameworks, displays, runLoop } = parts;
  const { lifecycle } = application;
  const { input } = frameworks;
  const { runLoopObservers: observers } = runLoop;
  const loop = displays.getRunLoop(MAIN_THREAD);
  if (observers.isWaiting(loop)) await observers.afterWaiting(loop, RunLoopMode.Default);
  await lifecycle.pump();
  await frameworks.foundation.pollMain();
  await observers.notify(loop, RunLoopMode.Default, RunLoopActivity.BeforeTimers);
  await runLoop.scheduler.pump();
  await observers.notify(loop, RunLoopMode.Default, RunLoopActivity.BeforeSources);
  await observers.performBlocks(loop, RunLoopMode.Default);
  if (lifecycle.active) await application.notifications.pump();
  await runLoop.audioPlayers.pump();
  await input.pumpAlerts();
  if (lifecycle.active) await input.pump();
  await runLoop.accelerometer.pump(lifecycle.active);
  await runLoop.deviceOrientation.pump(lifecycle.active);
  await core.late.bindings.controllers?.pump(lifecycle.active);
  for (const [pointer, display] of [...displays.displays]) {
    if (
      !lifecycle.active ||
      !display.scheduled ||
      display.paused ||
      time + FIRE_TOLERANCE_MS < display.next
    )
      continue;
    const period = display.interval * DISPLAY_INTERVAL_MS;
    display.next += (Math.floor((time + FIRE_TOLERANCE_MS - display.next) / period) + 1) * period;
    display.timestamp = time;
    await core.messenger.send(display.target, display.action, [pointer]);
  }
  await observers.beforeWaiting(loop, RunLoopMode.Default);
  await core.platform.service(workerSliceMs(time, performance.now()), true);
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
    let loopToken = 0;
    try {
      core.late.bindings.controllers?.start();
      await launch(parts, visibility, principal, delegate);
      // The loop turns many times per frame; one guest token serves every turn's pool.
      loopToken = memory.zero(LOOP_TOKEN_BYTES);
      options.closing?.listen();
      const { runLoopObservers: observers } = parts.runLoop;
      const loop = parts.displays.getRunLoop(MAIN_THREAD);
      await observers.entry(loop, RunLoopMode.Default);
      while (hasEventSource(parts)) {
        if (options.closing?.requested) await leave(parts, options.closing, loopToken);
        await application.lifecycle.pump();
        const refresh = nextDisplayRefresh(platform.signal, visibility),
          time = await (guest.threads?.remote ? guest.threads.idle(refresh) : refresh);
        ownership.poolPush(loopToken);
        try {
          await loopTurn(parts, time);
        } finally {
          await ownership.poolPop(loopToken, true);
        }
      }
      await observers.exit(loop, RunLoopMode.Default);
    } finally {
      guest.heap.free(loopToken);
      application.lifecycle.close();
      frameworks.input.disconnect();
      core.late.bindings.controllers?.close();
    }
    throw new Error(
      "UIApplication launched without a supported event source (key window or CADisplayLink)",
    );
  };
}
