import { floatBits } from "../abi/scalars";
import { drawableSize } from "../../graphics/drawable-placement";
import { Argument } from "../objc/host";
import { GlkClass } from "./constants";
import type { GlkHost } from "./host";
import { classOf } from "./host";
import { RECT_WORDS, ViewDisplay } from "./view-display";
import { installViewProperties } from "./view-properties";
import { installSnapshot } from "./snapshot";
import type { ViewState } from "./view-state";

/** GLKView: a UIView backed by a CAEAGLLayer that manages the framebuffer a context draws into. */
export function installGLKView(host: GlkHost): void {
  const CLASS = GlkClass.View;
  host.hostClass(CLASS, "UIView");
  const display = new ViewDisplay(host);
  const stateOf = (view: number) => display.stateOf(view);
  const { views } = display;
  const deleteDrawable = (state: ViewState) => display.deleteDrawable(state);

  host.method(CLASS, true, "layerClass", () => classOf(host, "Layer"));
  host.method(CLASS, false, "initWithFrame:context:", async (self, args) => {
    const frame = Array.from({ length: RECT_WORDS }, (_, index) => args(index));
    const state = stateOf(self);
    state.scaled = true;
    await host.send(self, "initWithFrame:", frame);
    await host.send(self, "setContentScaleFactor:", [
      floatBits(host.core.late.input().screenScale),
    ]);
    await host.send(self, "setContext:", [args(RECT_WORDS)]);
    return self;
  });
  host.method(CLASS, false, "context", (self) => stateOf(self).context);
  host.method(CLASS, false, "setContext:", async (self, args) => {
    const state = stateOf(self),
      context = args(Argument.First);
    if (context === state.context) return;
    host.retain(context);
    await deleteDrawable(state);
    const previous = state.context;
    state.context = context;
    if (previous) await host.release(previous);
  });
  installViewProperties(host, stateOf);
  installSnapshot(host, CLASS, display);
  const pixelSize = async (self: number) => {
    const layer = await host.object(self, "layer");
    const geometry = host.core.late.input().drawableGeometry(layer);
    return drawableSize(geometry) ?? { width: 0, height: 0 };
  };
  host.method(CLASS, false, "drawableWidth", async (self) => (await pixelSize(self)).width);
  host.method(CLASS, false, "drawableHeight", async (self) => (await pixelSize(self)).height);
  host.method(CLASS, false, "bindDrawable", async (self) => {
    await display.bind(self, stateOf(self));
  });
  host.method(CLASS, false, "deleteDrawable", async (self) => {
    await deleteDrawable(stateOf(self));
  });
  host.method(CLASS, false, "display", (self) => display.display(self, stateOf(self)));
  host.method(CLASS, false, "drawRect:", async (self, args) => {
    const { delegate } = stateOf(self);
    if (delegate)
      await host.send(
        delegate,
        "glkView:drawInRect:",
        [self, ...Array.from({ length: RECT_WORDS }, (_, index) => args(index))],
        true,
      );
  });
  const queueDisplay = (self: number) => display.queueDisplay(self);
  host.method(CLASS, false, "setNeedsDisplay", (self) => queueDisplay(self));
  host.method(CLASS, false, "setNeedsDisplayInRect:", (self) => queueDisplay(self));
  host.method(CLASS, false, "didMoveToWindow", async (self) => {
    if (await host.object(self, "window")) queueDisplay(self);
  });
  host.method(CLASS, false, "dealloc", async (self) => {
    const state = views.get(self);
    views.delete(self);
    if (state?.context) {
      await deleteDrawable(state);
      await host.release(state.context);
    }
    await host.deallocAs("UIView", self);
  });
}
