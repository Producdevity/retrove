import { floatBits } from "../abi/scalars";
import { COLOR_FORMAT_KEY } from "../objc/eagl-contexts";
import { GlkClass } from "./constants";
import {
  createDrawable,
  destroyDrawable,
  layerColorFormat,
  type DrawableObjects,
} from "./drawable";
import { GlEnum } from "./gl-constants";
import type { GlkHost } from "./host";
import { classOf } from "./host";
import { newViewState, type ViewState } from "./view-state";

export const RECT_WORDS = 4;
const SET_CURRENT = "setCurrentContext:";

/** The drawable and drawing of every GLKView. */
export class ViewDisplay {
  readonly views = new Map<number, ViewState>();
  constructor(private readonly host: GlkHost) {}

  stateOf(view: number): ViewState {
    let state = this.views.get(view);
    if (!state) this.views.set(view, (state = newViewState()));
    return state;
  }
  async prepare(view: number, state: ViewState): Promise<void> {
    const { host } = this;
    if (!state.scaled) {
      state.scaled = true;
      if ((await host.float(view, "contentScaleFactor")) === 1)
        await host.send(view, "setContentScaleFactor:", [
          floatBits(host.core.late.input().screenScale),
        ]);
    }
    if (state.propertiesApplied) return;
    state.propertiesApplied = true;
    const layer = await host.object(view, "layer");
    const properties = await host.object(
      host.classNamed(GlkClass.Dictionary),
      "dictionaryWithObject:forKey:",
      [host.string(layerColorFormat(state.colorFormat)), host.string(COLOR_FORMAT_KEY)],
    );
    await host.send(layer, "setDrawableProperties:", [properties]);
  }
  async deleteDrawable(state: ViewState): Promise<void> {
    const { host } = this;
    const { drawable } = state;
    if (!drawable) return;
    state.drawable = undefined;
    await host.withContext(state.context, () => destroyDrawable(host.gl, drawable));
  }
  async bind(view: number, state: ViewState): Promise<boolean> {
    const { host } = this;
    if (!state.context) return false;
    await this.prepare(view, state);
    await host.send(classOf(host, "Context"), SET_CURRENT, [state.context]);
    if (state.stale) {
      state.stale = false;
      await this.deleteDrawable(state);
    }
    if (!state.drawable) {
      const layer = await host.object(view, "layer");
      state.drawable = await createDrawable(
        host.gl,
        { depth: state.depthFormat, stencil: state.stencilFormat },
        async () =>
          Boolean(
            await host.send(state.context, "renderbufferStorage:fromDrawable:", [
              GlEnum.Renderbuffer,
              layer,
            ]),
          ),
      );
      if (state.drawable)
        await host.gl.call("Viewport", 0, 0, state.drawable.width, state.drawable.height);
    }
    if (!state.drawable) return false;
    await host.gl.call("BindFramebuffer", GlEnum.Framebuffer, state.drawable.framebuffer);
    return true;
  }
  display(view: number, state: ViewState): Promise<void> {
    const { host } = this;
    return this.draw(view, state, async ({ color }) => {
      await host.gl.call("BindRenderbuffer", GlEnum.Renderbuffer, color);
      await host.send(state.context, "presentRenderbuffer:", [GlEnum.Renderbuffer]);
    });
  }
  /** Draws the view, then hands its drawable to `finish`. */
  async draw(
    view: number,
    state: ViewState,
    finish: (drawable: DrawableObjects) => Promise<void>,
  ): Promise<void> {
    const { host } = this;
    if (state.drawing || !state.context) return;
    state.drawing = true;
    try {
      if (!(await this.bind(view, state)) || !state.drawable) return;
      const bounds = await host.structureOf(view, "bounds", [], RECT_WORDS);
      await host.send(view, "drawRect:", bounds);
      if (state.drawable) await finish(state.drawable);
    } finally {
      state.drawing = false;
    }
  }
  /** Draws on the next run loop turn, once, when setNeedsDisplay drives the view. */
  queueDisplay(self: number): void {
    const state = this.stateOf(self);
    if (!state.enableSetNeedsDisplay || state.redrawQueued) return;
    state.redrawQueued = true;
    this.host.later(async () => {
      state.redrawQueued = false;
      if (this.views.has(self)) await this.display(self, state);
    });
  }
}
