import { classOf } from "./host";
import type { GlkHost } from "./host";
import { frameInterval, newState, now, type ControllerState } from "./view-controller-state";

const Notification = {
  Resign: "UIApplicationWillResignActiveNotification",
  Activate: "UIApplicationDidBecomeActiveNotification",
} as const;
export const Observer = {
  Resign: "_glkWillResignActive:",
  Activate: "_glkDidBecomeActive:",
} as const;

export const FRAME_SELECTOR = "_glkFrame:";
export const FRAME_TARGET = "_GLKFrameTarget";
const RUN_LOOP_MODE = "kCFRunLoopDefaultMode";

/** Drives a GLKViewController's display link and frame timing. */
export class ControllerDriver {
  readonly controllers = new Map<number, ControllerState>();
  readonly targets = new Map<number, number>();
  constructor(private readonly host: GlkHost) {}
  stateOf(self: number): ControllerState {
    let state = this.controllers.get(self);
    if (!state) this.controllers.set(self, (state = newState()));
    return state;
  }
  async isGLKView(view: number): Promise<boolean> {
    return (
      Boolean(view) &&
      Boolean(await this.host.send(view, "isKindOfClass:", [classOf(this.host, "View")]))
    );
  }

  async frame(self: number, state: ControllerState): Promise<void> {
    const { host } = this;
    if (state.paused || !state.appeared) return;
    const view = await host.object(self, "view");
    const time = now();
    state.sinceFirstResume = time - (state.firstResume ?? time);
    state.sinceLastResume = time - state.lastResume;
    state.sinceLastUpdate = time - state.lastUpdate;
    await host.send(self, "update");
    state.lastUpdate = time;
    state.sinceLastDraw = time - state.lastDraw;
    if (await this.isGLKView(view)) await host.send(view, "display");
    state.lastDraw = time;
    state.framesDisplayed++;
  }
  async setPaused(self: number, state: ControllerState, paused: boolean): Promise<void> {
    const { host } = this;
    if (state.paused === paused) return;
    if (state.delegate)
      await host.send(state.delegate, "glkViewController:willPause:", [self, Number(paused)], true);
    state.paused = paused;
    if (state.link) await host.send(state.link, "setPaused:", [Number(paused || !state.appeared)]);
    if (!paused) this.resumed(state);
  }
  resumed(state: ControllerState): void {
    const time = now();
    state.firstResume ??= time;
    state.lastResume = time;
    state.lastUpdate = time;
    state.lastDraw = time;
  }
  async start(self: number, state: ControllerState): Promise<void> {
    const { host } = this;
    if (!state.link) {
      const proxy = host.alloc(host.classNamed(FRAME_TARGET));
      this.targets.set(proxy, self);
      state.target = proxy;
      const link = await host.object(
        classOf(host, "DisplayLink"),
        "displayLinkWithTarget:selector:",
        [proxy, host.selector(FRAME_SELECTOR)],
      );
      state.link = host.retain(link);
      await host.send(link, "addToRunLoop:forMode:", [
        await host.object(classOf(host, "RunLoop"), "mainRunLoop"),
        host.string(RUN_LOOP_MODE),
      ]);
    }
    await this.retime(state);
    await host.send(state.link, "setPaused:", [Number(state.paused)]);
    if (!state.paused) this.resumed(state);
  }
  async retime(state: ControllerState): Promise<void> {
    const { host } = this;
    if (state.link)
      await host.send(state.link, "setFrameInterval:", [
        frameInterval(state.preferredFramesPerSecond),
      ]);
  }
  async stop(state: ControllerState): Promise<void> {
    const { host } = this;
    if (!state.link) return;
    await host.send(state.link, "invalidate");
    await host.release(state.link);
    state.link = 0;
    this.targets.delete(state.target);
    await host.release(state.target);
    state.target = 0;
  }
  async observe(self: number, state: ControllerState): Promise<void> {
    const { host } = this;
    if (state.observing) return;
    state.observing = true;
    const center = await host.object(classOf(host, "NotificationCenter"), "defaultCenter");
    const pairs: readonly (readonly [string, string])[] = [
      [Notification.Resign, Observer.Resign],
      [Notification.Activate, Observer.Activate],
    ];
    for (const [notification, selector] of pairs)
      await host.send(center, "addObserver:selector:name:object:", [
        self,
        host.selector(selector),
        host.string(notification),
        0,
      ]);
  }
  /** A GLKView becomes the controller's: it draws through the controller and redraws on frames only. */
  async adoptView(self: number, view: number): Promise<void> {
    const { host } = this;
    if (!(await this.isGLKView(view))) return;
    if (!(await host.object(view, "delegate"))) await host.send(view, "setDelegate:", [self]);
    await host.send(view, "setEnableSetNeedsDisplay:", [0]);
  }
}
