import { installBasicAnimations } from "../animation/basic";
import { installTransactions } from "../animation/transactions";
import { installTimingFunctions } from "../animation/timing-functions";
import { installTransitions } from "../animation/transitions";
import { installLayerColors } from "../layer-colors";
import { installLayerTiming } from "../layer-timing";
import { installLayerProperties } from "../layer-properties";
import { installLayerFactory, installLayerTree } from "../layer";
import type { TouchUiHost } from "./ui-host";
import type { UiContext } from "./context";
import { rectangleMethod, requireCoreGraphics } from "./helpers";
import { Argument } from "../../objc/host";
import { applyAnimation } from "./view-data";

const LAYER_CLASS = "CALayer";

export function installLayers(ctx: UiContext, uiHost: TouchUiHost): void {
  const { services, helpers, kit, collections, getCoreGraphics } = ctx;
  const { data } = kit;
  const transactions = installTransactions({ ...uiHost, thread: helpers.thread, now: helpers.now });
  services.transactions.set(transactions);
  const layerGeometry = (self: number) => data(data(self).backingView || self);
  installLayerProperties({
    ...uiHost,
    geometry: layerGeometry,
    changed: (self, opacity) => {
      applyAnimation(
        layerGeometry(self),
        opacity ? "opacityAnimation" : "layoutAnimation",
        transactions.context(),
      );
    },
    pixels: (pointer) => getCoreGraphics()?.pixels(pointer),
    retainImage: (pointer) => {
      requireCoreGraphics(ctx).retain(pointer);
    },
    releaseImage: async (pointer) => {
      await requireCoreGraphics(ctx).release(pointer);
    },
  });
  const curve = installTimingFunctions(uiHost);
  services.basicAnimations.set(
    installBasicAnimations({
      ...uiHost,
      send: async (receiver, selector, args) => Number(await ctx.send(receiver, selector, args)),
      responds: helpers.responds,
      layer: layerGeometry,
      picture: data,
      isPicture: (pointer) => Boolean(getCoreGraphics()?.pixels(pointer)),
      items: collections.items,
      curve,
      now: helpers.now,
    }),
  );
  installTransitions(uiHost);
  installLayerColors({
    ...uiHost,
    rgba: (pointer) => getCoreGraphics()?.colors.rgba(pointer),
    retainColor: (pointer) => requireCoreGraphics(ctx).retain(pointer),
    releaseColor: async (pointer) => {
      await requireCoreGraphics(ctx).release(pointer);
    },
  });
  installLayerFactory({
    ...uiHost,
    view: layerGeometry,
    setFrame: (self, rect) => {
      kit.setFrame(data(self).backingView || self, rect);
      applyAnimation(layerGeometry(self), "layoutAnimation", transactions.context());
      return self;
    },
  });
  installLayerTree({
    ...uiHost,
    children: (pointer) => data(pointer).children,
    parent: (pointer) => data(pointer).parent,
    attach: kit.attach,
    detach: kit.detach,
    array: collections.array,
  });
  installLayerTiming({ ...uiHost, view: data });
  ctx.method(LAYER_CLASS, false, "setNeedsDisplay", (self) => {
    data(self).needsDisplay = true;
  });
  ctx.method(LAYER_CLASS, false, "setNeedsLayout", (self) => {
    data(self).needsLayout = true;
  });
  installLayerRendering(ctx);
  installLayerDealloc(ctx);
}

/** The part of a layer its clipping ancestors leave visible, and drawing a layer tree. */
function installLayerRendering(ctx: UiContext): void {
  const { services, kit, geo, method } = ctx;
  const { data } = kit;
  const owner = (layer: number) => data(layer).backingView || layer;
  rectangleMethod(ctx, LAYER_CLASS, "visibleRect", (layer) => {
    const self = owner(layer);
    let [left, top, width, height] = data(self).bounds;
    let right = left + width,
      bottom = top + height;
    for (let parent = data(self).parent; parent; parent = data(parent).parent) {
      const { bounds, clipsToBounds, masksToBounds, parent: next } = data(parent);
      if (next && !clipsToBounds && !masksToBounds) continue;
      const [x, y, w, h] = bounds;
      const corners = [
        geo.convertPoint([x, y], parent, self),
        geo.convertPoint([x + w, y], parent, self),
        geo.convertPoint([x, y + h], parent, self),
        geo.convertPoint([x + w, y + h], parent, self),
      ];
      const across = corners.map((corner) => corner[0]),
        down = corners.map((corner) => corner[1]);
      left = Math.max(left, Math.min(...across));
      top = Math.max(top, Math.min(...down));
      right = Math.min(right, Math.max(...across));
      bottom = Math.min(bottom, Math.max(...down));
    }
    width = right - left;
    height = bottom - top;
    return width > 0 && height > 0 ? [left, top, width, height] : [0, 0, 0, 0];
  });
  method(LAYER_CLASS, false, "renderInContext:", (layer, args) =>
    services.imageViews.get().renderInto(args(Argument.First), owner(layer)),
  );
}

function installLayerDealloc(ctx: UiContext): void {
  const { state, kit, releaseFromHost, getCoreGraphics } = ctx;
  ctx.method(LAYER_CLASS, false, "dealloc", async (self) => {
    await ctx.services.basicAnimations.get().forget(self);
    const view = state.views.get(self);
    if (view) {
      if (view.parent) kit.detach(self);
      for (const child of view.children) {
        kit.data(child).parent = 0;
        await releaseFromHost(child);
      }
      if (view.contents) await getCoreGraphics()?.release(view.contents);
      for (const color of [view.borderColor, view.layerBackgroundColor, view.shadowColor])
        if (color) await requireCoreGraphics(ctx).release(color);
      if (view.drawableProperties) await releaseFromHost(view.drawableProperties);
      state.views.delete(self);
    }
    await ctx.deallocObject(self);
  });
}
