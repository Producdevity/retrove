import { doubleBits, doubleFromBits, floatBits, floatFromBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { callImplementation } from "../../objc/registrars";
import { pointMethod } from "../touch/helpers";
import { classPointer, type UiContext } from "../touch/context";
import type { Point, PointLike } from "../touch/view-data";
import { ContinuousKind, ContinuousTracker } from "./continuous";
import type { Gestures } from "./gestures";

const Name = {
  Base: "UIGestureRecognizer",
  Pan: "UIPanGestureRecognizer",
  Pinch: "UIPinchGestureRecognizer",
  Rotation: "UIRotationGestureRecognizer",
  LongPress: "UILongPressGestureRecognizer",
  EdgePan: "UIScreenEdgePanGestureRecognizer",
} as const;
const KINDS = [
  [Name.Pan, ContinuousKind.Pan],
  [Name.Pinch, ContinuousKind.Pinch],
  [Name.Rotation, ContinuousKind.Rotation],
  [Name.LongPress, ContinuousKind.LongPress],
] as const;
/** UIRectEdge. */
const Edge = { Top: 1, Left: 2, Bottom: 4, Right: 8 } as const;
/** How near a screen edge a touch starts an edge pan. */
const EDGE_REACH = 20;

/** The recognizers that follow fingers through a whole gesture rather than complete once. */
export function installContinuousGestures(ctx: UiContext, gestures: Gestures): void {
  const { method, hostClass } = ctx;
  for (const [name, kind] of KINDS) {
    hostClass(name, Name.Base);
    installLifecycle(ctx, gestures, name, kind);
  }
  hostClass(Name.EdgePan, Name.Pan);
  method(Name.EdgePan, false, "edges", (self) => gestures.get(self).edges ?? 0);
  method(Name.EdgePan, false, "setEdges:", (self, args) => {
    gestures.get(self).edges = args(Argument.First);
  });
  method(Name.EdgePan, false, "initWithTarget:action:", (self, args) => {
    gestures.get(self).edges ??= 0;
    return callImplementation(
      ctx.lookup(classPointer(ctx.names, Name.Pan), "initWithTarget:action:"),
      self,
      args,
    );
  });
  installPan(ctx, gestures);
  installScales(ctx, gestures);
  installLongPress(ctx, gestures);
}

function track(gestures: Gestures, self: number, kind: ContinuousKind): ContinuousTracker {
  const recognizer = gestures.get(self);
  if (!recognizer.continuous) recognizer.continuous = new ContinuousTracker(kind);
  return recognizer.continuous;
}
function installLifecycle(
  ctx: UiContext,
  gestures: Gestures,
  name: string,
  kind: ContinuousKind,
): void {
  const create = (self: number): void => {
    const gesture = track(gestures, self, kind);
    gesture.accepts = (point) => acceptsStart(ctx, gestures, self, point);
  };
  ctx.method(name, false, "initWithTarget:action:", (self, args) => {
    create(self);
    return callImplementation(
      ctx.lookup(classPointer(ctx.names, Name.Base), "initWithTarget:action:"),
      self,
      args,
    );
  });
  ctx.method(name, false, "init", (self) => {
    create(self);
    return self;
  });
}
/** A screen edge pan starts only within reach of one of its edges. */
function acceptsStart(ctx: UiContext, gestures: Gestures, self: number, point: PointLike): boolean {
  const { view, edges } = gestures.get(self);
  if (edges === undefined) return true;
  if (!view) return false;
  const [x, y] = ctx.geo.convertPoint(point, ctx.state.window, view);
  const [bx, by, width, height] = ctx.kit.data(view).bounds;
  return (
    ((edges & Edge.Top) !== 0 && y - by <= EDGE_REACH) ||
    ((edges & Edge.Left) !== 0 && x - bx <= EDGE_REACH) ||
    ((edges & Edge.Bottom) !== 0 && by + height - y <= EDGE_REACH) ||
    ((edges & Edge.Right) !== 0 && bx + width - x <= EDGE_REACH)
  );
}
/** A vector from window space into the space of `view`, where nil means the window. */
function inView(ctx: UiContext, vector: PointLike, view: number): Point {
  const origin = ctx.geo.convertPoint([0, 0], 0, view);
  const end = ctx.geo.convertPoint(vector, 0, view);
  return [end[0] - origin[0], end[1] - origin[1]];
}
function inWindow(ctx: UiContext, vector: PointLike, view: number): Point {
  const origin = ctx.geo.convertPoint([0, 0], view, 0);
  const end = ctx.geo.convertPoint(vector, view, 0);
  return [end[0] - origin[0], end[1] - origin[1]];
}

function installPan(ctx: UiContext, gestures: Gestures): void {
  const pan = (self: number) => track(gestures, self, ContinuousKind.Pan);
  for (const [getter, setter, field] of [
    ["minimumNumberOfTouches", "setMinimumNumberOfTouches:", "minTouches"],
    ["maximumNumberOfTouches", "setMaximumNumberOfTouches:", "maxTouches"],
  ] as const) {
    ctx.method(Name.Pan, false, getter, (self) => pan(self)[field]);
    ctx.method(Name.Pan, false, setter, (self, args) => {
      pan(self)[field] = args(Argument.First);
    });
  }
  ctx.method(
    Name.Pan,
    false,
    "translationInView:",
    pointMethod(ctx, (self, args) => inView(ctx, pan(self).translation, args(Argument.First))),
  );
  ctx.method(
    Name.Pan,
    false,
    "velocityInView:",
    pointMethod(ctx, (self, args) => inView(ctx, pan(self).velocity, args(Argument.First))),
  );
  ctx.method(Name.Pan, false, "setTranslation:inView:", (self, args) => {
    const vector: Point = [
      floatFromBits(args(Argument.First)),
      floatFromBits(args(Argument.Second)),
    ];
    pan(self).setTranslation(inWindow(ctx, vector, args(Argument.Third)));
  });
}

function installScales(ctx: UiContext, gestures: Gestures): void {
  const pinch = (self: number) => track(gestures, self, ContinuousKind.Pinch);
  const rotation = (self: number) => track(gestures, self, ContinuousKind.Rotation);
  ctx.method(Name.Pinch, false, "scale", (self) => floatBits(pinch(self).scale));
  ctx.method(Name.Pinch, false, "setScale:", (self, args) => {
    pinch(self).setScale(floatFromBits(args(Argument.First)));
  });
  ctx.method(Name.Pinch, false, "velocity", (self) => floatBits(pinch(self).change));
  ctx.method(Name.Rotation, false, "rotation", (self) => floatBits(rotation(self).rotation));
  ctx.method(Name.Rotation, false, "setRotation:", (self, args) => {
    rotation(self).setRotation(floatFromBits(args(Argument.First)));
  });
  ctx.method(Name.Rotation, false, "velocity", (self) => floatBits(rotation(self).change));
}

function installLongPress(ctx: UiContext, gestures: Gestures): void {
  const press = (self: number) => track(gestures, self, ContinuousKind.LongPress);
  ctx.method(Name.LongPress, false, "minimumPressDuration", (self) =>
    doubleBits(press(self).duration),
  );
  ctx.method(Name.LongPress, false, "setMinimumPressDuration:", (self, args) => {
    press(self).duration = doubleFromBits(args(Argument.First), args(Argument.Second));
  });
  ctx.method(Name.LongPress, false, "allowableMovement", (self) => floatBits(press(self).movement));
  ctx.method(Name.LongPress, false, "setAllowableMovement:", (self, args) => {
    press(self).movement = floatFromBits(args(Argument.First));
  });
  ctx.method(Name.LongPress, false, "numberOfTouchesRequired", (self) => press(self).minTouches);
  ctx.method(Name.LongPress, false, "setNumberOfTouchesRequired:", (self, args) => {
    press(self).minTouches = args(Argument.First);
  });
  ctx.method(Name.LongPress, false, "numberOfTapsRequired", (self) => press(self).taps);
  ctx.method(Name.LongPress, false, "setNumberOfTapsRequired:", (self, args) => {
    press(self).taps = args(Argument.First);
  });
}
