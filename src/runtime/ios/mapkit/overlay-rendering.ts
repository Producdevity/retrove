import { floatBits, floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { floatsMethod } from "../spritekit/host";
import { MapClass } from "./constants";
import type { MapHost } from "./host";
import type { MapPoint, MapRect } from "./projection";
import { doublesMethod, pointAt, pointDoubles, rectAt, rectDoubles, rectFrom } from "./values";

const RECT_FIELDS = 4;
const POINT_FIELDS = 2;
const ONE = floatBits(1);

/** What draws an overlay: an MKOverlayRenderer, or an MKOverlayView as before iOS 7. */
export interface Rendering {
  /** The retained overlay, whose rectangle the drawing coordinates start from. */
  overlay: number;
  origin: MapPoint;
  alpha: number;
}
export interface Renderings {
  get(self: number): Rendering;
  /** Tells the map that shows the renderer to draw it again. */
  redraw(self: number): Promise<void>;
  /** Makes `self` the renderer of the overlay. */
  assign(self: number, overlay: number): Promise<number>;
}
/** Runs a renderer's own clean-up and then that of the class it is built on. */
export type FinishRenderer = (self: number) => Promise<void>;

export const boundingRect = async (host: MapHost, overlay: number): Promise<MapRect> =>
  rectFrom(await host.doubles(overlay, "boundingMapRect", [], RECT_FIELDS));

/**
 * The two base classes. A renderer draws in map points that start at the corner of its overlay's
 * bounding rectangle, and the context is already scaled to the screen.
 */
export function installRenderers(
  host: MapHost,
  redraw: (self: number) => Promise<void>,
): Renderings {
  const states = new Map<number, Rendering>();
  const get = (self: number): Rendering => {
    let state = states.get(self);
    if (!state) {
      state = { overlay: 0, origin: { x: 0, y: 0 }, alpha: ONE };
      states.set(self, state);
    }
    return state;
  };
  const assign: Renderings["assign"] = async (self, overlay) => {
    const state = get(self),
      previous = state.overlay;
    state.overlay = overlay ? host.retain(overlay) : 0;
    if (previous) await host.release(previous);
    if (overlay) state.origin = await boundingRect(host, overlay);
    return self;
  };
  host.hostClass(MapClass.Renderer, "NSObject");
  host.hostClass(MapClass.OverlayView, "UIView");
  for (const className of [MapClass.Renderer, MapClass.OverlayView]) {
    installConversions(host, className, get);
    host.method(className, false, "initWithOverlay:", (self, args) =>
      assign(self, args(Argument.First)),
    );
    host.method(className, false, "overlay", (self) => get(self).overlay);
    host.method(className, false, "canDrawMapRect:zoomScale:", () => 1);
    host.method(className, false, "drawMapRect:zoomScale:inContext:", () => undefined);
    for (const selector of [
      "setNeedsDisplay",
      "setNeedsDisplayInMapRect:",
      "setNeedsDisplayInMapRect:zoomScale:",
    ])
      host.method(className, false, selector, redraw);
    host.method(className, false, "dealloc", async (self) => {
      const overlay = states.get(self)?.overlay;
      states.delete(self);
      if (overlay) await host.release(overlay);
      if (className === MapClass.OverlayView) await host.deallocAs("UIView", self);
      else host.destroy(self);
    });
  }
  host.method(MapClass.Renderer, false, "alpha", (self) => get(self).alpha);
  host.method(MapClass.Renderer, false, "setAlpha:", (self, args) => {
    get(self).alpha = args(Argument.First);
    return redraw(self);
  });
  host.method(MapClass.Renderer, false, "contentScaleFactor", () =>
    floatBits(host.core.late.input().screenScale),
  );
  return { get, redraw, assign };
}

function installConversions(
  host: MapHost,
  className: string,
  get: (self: number) => Rendering,
): void {
  const floats = (args: (index: number) => number, count: number): number[] =>
    Array.from({ length: count }, (_, index) => floatFromBits(args(index)));
  floatsMethod(host, className, false, "pointForMapPoint:", (self, args) => {
    const { x, y } = pointAt(args),
      { origin } = get(self);
    return [x - origin.x, y - origin.y];
  });
  floatsMethod(host, className, false, "rectForMapRect:", (self, args) => {
    const { x, y, width, height } = rectAt(args),
      { origin } = get(self);
    return [x - origin.x, y - origin.y, width, height];
  });
  doublesMethod(host, className, "mapPointForPoint:", (self, args) => {
    const [x = 0, y = 0] = floats(args, POINT_FIELDS),
      { origin } = get(self);
    return pointDoubles({ x: x + origin.x, y: y + origin.y });
  });
  doublesMethod(host, className, "mapRectForRect:", (self, args) => {
    const [x = 0, y = 0, width = 0, height = 0] = floats(args, RECT_FIELDS),
      { origin } = get(self);
    return rectDoubles({ x: x + origin.x, y: y + origin.y, width, height });
  });
}
