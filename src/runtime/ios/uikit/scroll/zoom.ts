import { floatBits, floatFromBits, GeometryField } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { SCROLL_CLASS, Axis, type Point, type ScrollHost, type ScrollViews } from "./state";

const PINCH = "UIPinchGestureRecognizer";
const PAN = "UIPanGestureRecognizer";
const PINCH_ACTION = "_zoomPinch:";
const BOOL_MASK = 0xff;
const Recognizer = { Began: 1, Ended: 3, Cancelled: 4 } as const;
const ZoomArgument = { AnimatedScale: 1, AnimatedRect: 4 } as const;
const HALF = 0.5;
const RECTANGLE = [Argument.First, Argument.Second, Argument.Third, Argument.Fourth];

/** Zooming through viewForZoomingInScrollView: and the pinch recognizer that drives it. */
class Zooming {
  constructor(
    private readonly host: ScrollHost,
    private readonly views: ScrollViews,
  ) {}

  async target(self: number): Promise<number> {
    const delegate = this.views.get(self).delegate;
    if (!delegate) return 0;
    const view = await this.host.send(delegate, "viewForZoomingInScrollView:", [self], true);
    return typeof view === "number" ? view : 0;
  }
  async begin(self: number, target: number): Promise<void> {
    this.views.get(self).zoom.zooming = true;
    await this.views.notify(self, "scrollViewWillBeginZooming:withView:", [target]);
  }
  async end(self: number, target: number): Promise<void> {
    const zoom = this.views.get(self).zoom;
    zoom.zooming = false;
    await this.views.notify(self, "scrollViewDidEndZooming:withView:atScale:", [
      target,
      floatBits(zoom.scale),
    ]);
  }
  /** Scales the zoomed view about its centre and keeps the same part of it on screen. */
  async scale(self: number, requested: number, target: number): Promise<boolean> {
    const state = this.views.get(self),
      zoom = state.zoom;
    const next = Math.min(zoom.maximum, Math.max(zoom.minimum, requested));
    if (!target || !Number.isFinite(next) || next <= 0 || next === zoom.scale) return false;
    const ratio = next / zoom.scale;
    const own = this.host.view(self).bounds;
    const [x, y, width, height] = this.host.view(target).frame;
    const viewport: Point = [own[GeometryField.Width], own[GeometryField.Height]];
    const offset = this.views.offset(self);
    const middle: Point = [
      offset[Axis.X] + viewport[Axis.X] * HALF,
      offset[Axis.Y] + viewport[Axis.Y] * HALF,
    ];
    zoom.scale = next;
    await this.host.send(target, "setTransform:", [next, 0, 0, next, 0, 0].map(floatBits));
    await this.host.send(
      target,
      "setCenter:",
      [(x + width * HALF) * ratio, (y + height * HALF) * ratio].map(floatBits),
    );
    state.size = [state.size[Axis.X] * ratio, state.size[Axis.Y] * ratio];
    await this.views.setOffset(
      self,
      this.views.clamp(self, [
        middle[Axis.X] * ratio - viewport[Axis.X] * HALF,
        middle[Axis.Y] * ratio - viewport[Axis.Y] * HALF,
      ]),
    );
    await this.views.notify(self, "scrollViewDidZoom:");
    return true;
  }
  async setScale(self: number, requested: number, animated: boolean): Promise<void> {
    const target = await this.target(self);
    if (!target) return;
    if (animated) await this.begin(self, target);
    await this.scale(self, requested, target);
    if (animated) await this.end(self, target);
  }
  async zoomToRect(self: number, rect: readonly number[], animated: boolean): Promise<void> {
    const target = await this.target(self);
    const [x = 0, y = 0, width = 0, height = 0] = rect;
    if (!target || !(width > 0) || !(height > 0)) return;
    const bounds = this.host.view(self).bounds;
    const fit = Math.min(
      bounds[GeometryField.Width] / width,
      bounds[GeometryField.Height] / height,
    );
    if (animated) await this.begin(self, target);
    await this.scale(self, fit, target);
    const scale = this.views.get(self).zoom.scale;
    await this.views.setOffset(self, this.views.clamp(self, [x * scale, y * scale]));
    if (animated) await this.end(self, target);
  }
  /** Creates the pinch recognizer that zooms, once, and attaches it. */
  async pinch(self: number): Promise<number> {
    const zoom = this.views.get(self).zoom;
    if (zoom.pinch) return zoom.pinch;
    const recognizer = this.host.create(PINCH);
    zoom.pinch = Number(await this.host.send(recognizer, "init"));
    await this.host.send(zoom.pinch, "addTarget:action:", [self, this.host.selector(PINCH_ACTION)]);
    await this.host.send(self, "addGestureRecognizer:", [zoom.pinch]);
    return zoom.pinch;
  }
  async pan(self: number): Promise<number> {
    const zoom = this.views.get(self).zoom;
    if (!zoom.pan) {
      const recognizer = this.host.create(PAN);
      zoom.pan = Number(await this.host.send(recognizer, "init"));
    }
    return zoom.pan;
  }
  async dispose(self: number): Promise<void> {
    const zoom = this.views.states.get(self)?.zoom;
    for (const recognizer of [zoom?.pan, zoom?.pinch])
      if (recognizer) await this.host.release(recognizer);
  }
  async pinched(self: number, recognizer: number): Promise<void> {
    const zoom = this.views.get(self).zoom;
    const state = Number(await this.host.send(recognizer, "state")),
      factor = floatFromBits(Number(await this.host.send(recognizer, "scale")));
    const target = await this.target(self);
    if (!target || zoom.maximum <= zoom.minimum) return;
    if (state === Recognizer.Began) {
      zoom.start = zoom.scale;
      await this.begin(self, target);
    } else if (state === Recognizer.Ended || state === Recognizer.Cancelled)
      await this.end(self, target);
    else await this.scale(self, zoom.start * factor, target);
  }
}

const NUMBER_PROPERTIES = [
  ["minimumZoomScale", "setMinimumZoomScale:", "minimum"],
  ["maximumZoomScale", "setMaximumZoomScale:", "maximum"],
] as const;

export function installZoom(
  host: ScrollHost,
  views: ScrollViews,
): { dispose: (self: number) => Promise<void>; delegated: (self: number) => Promise<void> } {
  const zooming = new Zooming(host, views);
  const zoomable = async (self: number) => {
    const zoom = views.get(self).zoom;
    if (zoom.maximum > zoom.minimum) await zooming.pinch(self);
  };
  for (const [getter, setter, key] of NUMBER_PROPERTIES) {
    host.method(SCROLL_CLASS, false, getter, (self) => floatBits(views.get(self).zoom[key]));
    host.method(SCROLL_CLASS, false, setter, async (self, args) => {
      views.get(self).zoom[key] = floatFromBits(args(Argument.First));
      await zoomable(self);
    });
  }
  host.method(SCROLL_CLASS, false, "zoomScale", (self) => floatBits(views.get(self).zoom.scale));
  host.method(SCROLL_CLASS, false, "setZoomScale:", (self, args) =>
    zooming.setScale(self, floatFromBits(args(Argument.First)), false),
  );
  host.method(SCROLL_CLASS, false, "setZoomScale:animated:", (self, args) =>
    zooming.setScale(
      self,
      floatFromBits(args(Argument.First)),
      (args(ZoomArgument.AnimatedScale) & BOOL_MASK) !== 0,
    ),
  );
  host.method(SCROLL_CLASS, false, "zoomToRect:animated:", (self, args) =>
    zooming.zoomToRect(
      self,
      RECTANGLE.map((index) => floatFromBits(args(index))),
      (args(ZoomArgument.AnimatedRect) & BOOL_MASK) !== 0,
    ),
  );
  host.method(SCROLL_CLASS, false, PINCH_ACTION, (self, args) =>
    zooming.pinched(self, args(Argument.First)),
  );
  host.method(SCROLL_CLASS, false, "pinchGestureRecognizer", (self) => zooming.pinch(self));
  host.method(SCROLL_CLASS, false, "panGestureRecognizer", (self) => zooming.pan(self));
  host.method(SCROLL_CLASS, false, "directionalPressGestureRecognizer", () => 0);
  host.method(SCROLL_CLASS, false, "bouncesZoom", (self) => Number(views.get(self).zoom.bounces));
  host.method(SCROLL_CLASS, false, "setBouncesZoom:", (self, args) => {
    views.get(self).zoom.bounces = (args(Argument.First) & BOOL_MASK) !== 0;
  });
  host.method(SCROLL_CLASS, false, "isZooming", (self) => Number(views.get(self).zoom.zooming));
  host.method(SCROLL_CLASS, false, "isZoomBouncing", () => 0);
  host.method(SCROLL_CLASS, false, "isTracking", (self) => Number(views.get(self).dragging));
  for (const [getter, setter, key] of [
    ["keyboardDismissMode", "setKeyboardDismissMode:", "keyboardDismissMode"],
    ["indexDisplayMode", "setIndexDisplayMode:", "indexDisplayMode"],
  ] as const) {
    host.method(SCROLL_CLASS, false, getter, (self) => views.get(self)[key]);
    host.method(SCROLL_CLASS, false, setter, (self, args) => {
      views.get(self)[key] = args(Argument.First);
    });
  }
  host.method(SCROLL_CLASS, false, "touchesShouldBegin:withEvent:inContentView:", () => 1);
  host.method(SCROLL_CLASS, false, "touchesShouldCancelInContentView:", (_, args) =>
    Number(!host.isControl(args(Argument.First))),
  );
  return { dispose: (self) => zooming.dispose(self), delegated: zoomable };
}
