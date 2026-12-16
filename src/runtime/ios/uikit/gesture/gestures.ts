import { Argument, type HostResult } from "../../objc/host";
import { callImplementation } from "../../objc/registrars";
import { pointMethod } from "../touch/helpers";
import { classPointer, type TouchRecord, type UiContext } from "../touch/context";
import { PointerPhase, type PointerSample } from "../touch/pointer-queue";
import { SwipeTracker } from "./swipe-tracker";
import { TapTracker } from "./tap-tracker";
import type { GestureTracker } from "./tracker";

const GestureClass = {
  Base: "UIGestureRecognizer",
  Tap: "UITapGestureRecognizer",
  Swipe: "UISwipeGestureRecognizer",
} as const;
const VIEW_CLASS = "UIView";
const GestureState = { Possible: 0, Ended: 3 } as const;
/** Only UIControl implements it. */
const CONTROL_SELECTOR = "allControlEvents";
const SHOULD_BEGIN = "gestureRecognizerShouldBegin:";
const SHOULD_RECEIVE = "gestureRecognizer:shouldReceiveTouch:";
const BOOL_MASK = 0xff;

interface GestureAction {
  readonly target: number;
  readonly selector: number;
}
interface Recognizer {
  actions: GestureAction[];
  view: number;
  delegate: number;
  state: number;
  enabled: boolean;
  cancelsTouchesInView: boolean;
  delaysTouchesBegan: boolean;
  delaysTouchesEnded: boolean;
  readonly tap: TapTracker;
  /** Set for a swipe recognizer, which tracks this instead of taps. */
  swipe?: SwipeTracker;
}
const tracker = ({ tap, swipe }: Recognizer): GestureTracker => swipe ?? tap;
function createRecognizer(): Recognizer {
  return {
    actions: [],
    view: 0,
    delegate: 0,
    state: GestureState.Possible,
    enabled: true,
    cancelsTouchesInView: true,
    delaysTouchesBegan: false,
    delaysTouchesEnded: true,
    tap: new TapTracker(),
  };
}
function completes(gesture: GestureTracker, { type, id, point, time }: PointerSample): boolean {
  switch (type) {
    case PointerPhase.Down:
      return gesture.begin(id, point, time);
    case PointerPhase.Move:
      return gesture.move(id, point, time);
    case PointerPhase.Up:
      return gesture.end(id, point, time);
    default:
      gesture.cancel(id);
      return false;
  }
}
const truthy = (value: HostResult): boolean => typeof value === "number" && !!(value & BOOL_MASK);

/** Gesture recognizers by object, and the views they are attached to. */
export class Gestures {
  private readonly recognizers = new Map<number, Recognizer>();
  private readonly views = new Map<number, number[]>();
  constructor(private readonly ctx: UiContext) {}

  get(self: number): Recognizer {
    let recognizer = this.recognizers.get(self);
    if (!recognizer) {
      recognizer = createRecognizer();
      this.recognizers.set(self, recognizer);
    }
    return recognizer;
  }
  remove(self: number): void {
    this.recognizers.delete(self);
  }
  attached(view: number): readonly number[] {
    return this.views.get(view) ?? [];
  }
  async attach(view: number, self: number): Promise<void> {
    const recognizer = this.get(self);
    if (recognizer.view === view) return;
    this.ctx.retain(self);
    if (recognizer.view) await this.detach(recognizer.view, self);
    recognizer.view = view;
    this.views.set(view, [...this.attached(view), self]);
  }
  async detach(view: number, self: number): Promise<void> {
    const attached = this.attached(view);
    if (!attached.includes(self)) return;
    this.views.set(
      view,
      attached.filter((other) => other !== self),
    );
    const recognizer = this.get(self);
    recognizer.view = 0;
    tracker(recognizer).reset();
    await this.ctx.releaseFromHost(self);
  }
  async removeView(view: number): Promise<void> {
    for (const self of this.attached(view)) await this.detach(view, self);
    this.views.delete(view);
  }

  /** The recognizers on the touched view and its ancestors that accept the touch, deepest first. */
  async receivers(touch: TouchRecord): Promise<number[]> {
    const { kit, helpers } = this.ctx;
    const accepted: number[] = [];
    let insideControl = false;
    for (let view = touch.target; view; view = kit.data(view).parent) {
      for (const self of this.attached(view)) {
        const { enabled, delegate, tap, swipe } = this.get(self);
        // A control's own action wins over a single tap on one of its ancestors.
        if (!enabled || (insideControl && !swipe && tap.taps === 1 && tap.touches === 1)) continue;
        if (await this.allows(delegate, SHOULD_RECEIVE, [self, touch.ptr])) accepted.push(self);
      }
      insideControl ||= helpers.responds(view, CONTROL_SELECTOR);
    }
    return accepted;
  }
  /** Feeds a touch to its recognizers; true when one recognized it and cancels it in its view. */
  async handle(touch: TouchRecord, sample: PointerSample): Promise<boolean> {
    const recognized: number[] = [];
    for (const self of touch.recognizers) {
      const recognizer = this.recognizers.get(self);
      if (!recognizer?.view) continue;
      const gesture = tracker(recognizer);
      if (touch.pan || !recognizer.enabled) gesture.reset();
      if (completes(gesture, sample)) recognized.push(self);
    }
    recognized.sort((a, b) => this.get(b).tap.taps - this.get(a).tap.taps);
    for (const self of recognized) {
      if (await this.allows(this.get(self).delegate, SHOULD_BEGIN, [self])) return this.fire(self);
    }
    return false;
  }
  private async allows(delegate: number, selector: string, args: number[]): Promise<boolean> {
    if (!this.ctx.helpers.responds(delegate, selector)) return true;
    return truthy(await this.ctx.send(delegate, selector, args));
  }
  private async fire(self: number): Promise<boolean> {
    const { retain, releaseFromHost, selectorName, send } = this.ctx;
    const recognizer = this.get(self);
    const { cancelsTouchesInView } = recognizer;
    retain(self);
    recognizer.state = GestureState.Ended;
    try {
      for (const { target, selector } of [...recognizer.actions]) {
        const name = selectorName(selector);
        await send(target, name, name.includes(":") ? [self] : []);
      }
    } finally {
      recognizer.state = GestureState.Possible;
      await releaseFromHost(self);
    }
    return cancelsTouchesInView;
  }
}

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
  method(
    GestureClass.Base,
    false,
    "numberOfTouches",
    (self) => tracker(gestures.get(self)).fingers.length,
  );
  method(
    GestureClass.Base,
    false,
    "locationInView:",
    pointMethod(ctx, (self, args) =>
      ctx.geo.convertPoint(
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
