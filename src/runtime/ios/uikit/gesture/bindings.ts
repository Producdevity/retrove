import { Argument } from "../../objc/host";
import { callImplementation } from "../../objc/registrars";
import { pointMethod } from "../touch/helpers";
import { classPointer, type UiContext } from "../touch/context";
import { Gestures } from "./gestures";
import { tracker } from "./recognizer";
import { installContinuousGestures } from "./continuous-bindings";
import { installRelations } from "./relations";
import { SwipeTracker } from "./swipe-tracker";

const GestureClass = {
  Base: "UIGestureRecognizer",
  Tap: "UITapGestureRecognizer",
  Swipe: "UISwipeGestureRecognizer",
} as const;
const VIEW_CLASS = "UIView";
const BOOL_MASK = 0xff;

function installTargets(ctx: UiContext, gestures: Gestures): void {
  const add = (self: number, target: number, selector: number) => {
    if (!target || !selector) return;
    const { actions } = gestures.get(self);
    if (!actions.some((action) => action.target === target && action.selector === selector))
      actions.push({ target, selector });
  };
  ctx.method(GestureClass.Base, false, "initWithTarget:action:", (self, args) => {
    add(self, args(Argument.First), args(Argument.Second));
    return self;
  });
  ctx.method(GestureClass.Base, false, "addTarget:action:", (self, args) =>
    add(self, args(Argument.First), args(Argument.Second)),
  );
  ctx.method(GestureClass.Base, false, "removeTarget:action:", (self, args) => {
    const target = args(Argument.First),
      selector = args(Argument.Second),
      recognizer = gestures.get(self);
    recognizer.actions = recognizer.actions.filter(
      (action) =>
        (target && action.target !== target) || (selector && action.selector !== selector),
    );
  });
}

function installProperties(ctx: UiContext, gestures: Gestures): void {
  const { method } = ctx;
  for (const [getter, setter, field] of [
    ["isEnabled", "setEnabled:", "enabled"],
    ["cancelsTouchesInView", "setCancelsTouchesInView:", "cancelsTouchesInView"],
    ["delaysTouchesBegan", "setDelaysTouchesBegan:", "delaysTouchesBegan"],
    ["delaysTouchesEnded", "setDelaysTouchesEnded:", "delaysTouchesEnded"],
  ] as const) {
    method(GestureClass.Base, false, getter, (self) => Number(gestures.get(self)[field]));
    method(GestureClass.Base, false, setter, (self, args) => {
      gestures.get(self)[field] = !!(args(Argument.First) & BOOL_MASK);
    });
  }
  method(GestureClass.Base, false, "view", (self) => gestures.get(self).view);
  method(GestureClass.Base, false, "state", (self) => gestures.get(self).state);
  method(GestureClass.Base, false, "delegate", (self) => gestures.get(self).delegate);
  method(GestureClass.Base, false, "setDelegate:", (self, args) => {
    gestures.get(self).delegate = args(Argument.First);
  });
  method(GestureClass.Base, false, "numberOfTouches", (self) => gestures.fingers(self).length);
  method(
    GestureClass.Base,
    false,
    "locationInView:",
    pointMethod(ctx, (self, args) =>
      ctx.geo.convertPoint(
        gestures.get(self).continuous?.location() ??
          tracker(gestures.get(self)).location() ?? [0, 0],
        ctx.state.window,
        args(Argument.First),
      ),
    ),
  );
  for (const [getter, setter, field] of [
    ["numberOfTapsRequired", "setNumberOfTapsRequired:", "taps"],
    ["numberOfTouchesRequired", "setNumberOfTouchesRequired:", "touches"],
  ] as const) {
    method(GestureClass.Tap, false, getter, (self) => gestures.get(self).tap[field]);
    method(GestureClass.Tap, false, setter, (self, args) => {
      gestures.get(self).tap[field] = args(Argument.First);
    });
  }
}

function installSwipes(ctx: UiContext, gestures: Gestures): void {
  const swipe = (self: number) => (gestures.get(self).swipe ??= new SwipeTracker());
  ctx.method(GestureClass.Swipe, false, "initWithTarget:action:", (self, args) => {
    swipe(self);
    return callImplementation(
      ctx.lookup(classPointer(ctx.names, GestureClass.Base), "initWithTarget:action:"),
      self,
      args,
    );
  });
  ctx.method(GestureClass.Swipe, false, "init", (self) => {
    swipe(self);
    return self;
  });
  for (const [getter, setter, field] of [
    ["direction", "setDirection:", "direction"],
    ["numberOfTouchesRequired", "setNumberOfTouchesRequired:", "touches"],
  ] as const) {
    ctx.method(GestureClass.Swipe, false, getter, (self) => swipe(self)[field]);
    ctx.method(GestureClass.Swipe, false, setter, (self, args) => {
      swipe(self)[field] = args(Argument.First);
    });
  }
}

/** Tap and swipe recognizers, and the UIView methods that attach recognizers. */
export function installGestures(ctx: UiContext): Gestures {
  const { method, hostClass, destroy, collections } = ctx;
  const gestures = new Gestures(ctx);
  hostClass(GestureClass.Base, "NSObject");
  hostClass(GestureClass.Tap, GestureClass.Base);
  hostClass(GestureClass.Swipe, GestureClass.Base);
  installTargets(ctx, gestures);
  installSwipes(ctx, gestures);
  installProperties(ctx, gestures);
  installContinuousGestures(ctx, gestures);
  installRelations(ctx, gestures);
  method(GestureClass.Base, false, "dealloc", (self) => {
    gestures.remove(self);
    destroy(self);
  });
  method(VIEW_CLASS, false, "addGestureRecognizer:", (self, args) =>
    args(Argument.First) ? gestures.attach(self, args(Argument.First)) : undefined,
  );
  method(VIEW_CLASS, false, "removeGestureRecognizer:", (self, args) =>
    gestures.detach(self, args(Argument.First)),
  );
  method(VIEW_CLASS, false, "gestureRecognizers", (self) =>
    collections.array(gestures.attached(self)),
  );
  return gestures;
}
