import { SkClass } from "../constants";
import type { SkHost } from "../host";
import type { ViewState } from "./view-state";

const TARGET_CLASS = "_SKFrameTarget";
const FRAME_SELECTOR = "_skFrame:";
const RUN_LOOP_MODE = "kCFRunLoopDefaultMode";

/** Runs a view's frames from a CADisplayLink of its own. */
export class FrameLinks {
  readonly #views = new Map<number, ViewState>();
  constructor(private readonly host: SkHost) {}

  install(frame: (view: number) => Promise<void>): void {
    this.host.hostClass(TARGET_CLASS, "NSObject");
    this.host.method(TARGET_CLASS, false, FRAME_SELECTOR, async (target) => {
      const view = this.#views.get(target);
      if (view) await this.host.send(view.pointer, FRAME_SELECTOR);
    });
    this.host.method(SkClass.View, false, FRAME_SELECTOR, (self) => frame(self));
    // Time spent in the background is not scene time.
    this.host.onForeground(() => {
      for (const view of this.#views.values()) view.last = undefined;
    });
  }
  async start(view: ViewState): Promise<void> {
    const { host } = this;
    if (view.link) return;
    view.target = host.alloc(host.classNamed(TARGET_CLASS));
    this.#views.set(view.target, view);
    const link = await host.object(
      host.classNamed("CADisplayLink"),
      "displayLinkWithTarget:selector:",
      [view.target, host.selector(FRAME_SELECTOR)],
    );
    view.link = host.retain(link);
    await this.retime(view);
    await host.send(link, "addToRunLoop:forMode:", [
      await host.object(host.classNamed("NSRunLoop"), "mainRunLoop"),
      host.string(RUN_LOOP_MODE),
    ]);
  }
  async retime(view: ViewState): Promise<void> {
    if (view.link) await this.host.send(view.link, "setFrameInterval:", [view.frameInterval]);
  }
  async stop(view: ViewState): Promise<void> {
    const { host } = this;
    if (!view.link) return;
    const { link, target } = view;
    view.link = view.target = 0;
    this.#views.delete(target);
    await host.send(link, "invalidate");
    await host.release(link);
    await host.release(target);
  }
}
