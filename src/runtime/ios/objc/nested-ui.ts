import { DISPLAY_INTERVAL_MS } from "../uikit/application/display-refresh";
import { ApplicationState } from "../uikit/application/lifecycle";
import type { Application } from "./application";
import type { ObjcCore } from "./core";

/** The refreshes that have to pass between two pumps. */
const MINIMUM_REFRESHES = 0.5;

/** UIKit's part in the runs a game makes of the main run loop itself. */
export interface NestedUI {
  /** Whether UIApplicationMain has started, which gives the main run loop its sources. */
  readonly started: () => boolean;
  /** Whether the display refreshes for the app, which it does not in the background. */
  readonly displays: () => boolean;
  /** Whether a display refresh has passed since the last pump. */
  readonly ready: () => boolean;
  /** Pumps animations, events and drawing at most twice per refresh; true when it did. */
  readonly pump: () => Promise<boolean>;
}
/**
 * Games that run their own loop with CFRunLoopRunInMode still get touches and UIKit drawing on the
 * main thread: both are sources in the common modes. A handler that runs the loop again gets them
 * there too, however deep. Until the application is active only animations move, but a refresh
 * still counts as a turn, as launching has sources of its own.
 */
export function nestedUIPump(core: ObjcCore, application: Application): NestedUI {
  let pumpedAt = -Infinity;
  const started = () => application.state.application !== 0;
  return {
    started,
    displays: () => application.lifecycle.state !== ApplicationState.Background,
    ready: () => started() && performance.now() - pumpedAt >= DISPLAY_INTERVAL_MS,
    async pump() {
      const now = performance.now();
      if (!started() || now - pumpedAt < DISPLAY_INTERVAL_MS * MINIMUM_REFRESHES) return false;
      pumpedAt = now;
      await core.late.scheduler().animate();
      if (!application.lifecycle.active) return true;
      await core.late.input().pumpAlerts();
      await core.late.input().pump();
      await core.late.bindings.controllers?.pumpNested();
      return true;
    },
  };
}
