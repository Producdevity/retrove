import { floatBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { truthy } from "../gesture/arbitration";
import type { UiContext } from "../touch/context";
import { installConstraintStubs } from "./constraints";
import { installMotionEffects } from "./motion";

const VIEW = "UIView";
const BOOL_MASK = 0xff;
/** UIViewTintAdjustmentMode. */
const TintAdjustment = { Automatic: 0, Normal: 1 } as const;
const NO_FRAME = [0, 0, 0, 0];
const STRING_PROPERTIES = ["accessibilityIdentifier", "restorationIdentifier"] as const;
/** Callbacks UIView only declares, so a subclass's call to super does nothing. */
const NO_OPS = [
  "willMoveToSuperview:",
  "willMoveToWindow:",
  "didMoveToSuperview",
  "didMoveToWindow",
  "didAddSubview:",
  "willRemoveSubview:",
  "tintColorDidChange",
  "encodeRestorableStateWithCoder:",
  "decodeRestorableStateWithCoder:",
] as const;

/** UIView conveniences that only read or arrange the view tree, and store what an app sets. */
export function installViewExtras(ctx: UiContext): void {
  const { method, stored, kit, send, collections, services } = ctx;
  for (const selector of NO_OPS) method(VIEW, false, selector, () => undefined);
  method(VIEW, false, "gestureRecognizerShouldBegin:", () => 1);
  method(VIEW, false, "init", (self) => send(self, "initWithFrame:", NO_FRAME.map(floatBits)));
  const subtree = (view: number): number[] => [
    view,
    ...kit.data(view).children.flatMap((child) => subtree(child)),
  ];
  method(VIEW, false, "isDescendantOfView:", (self, args) => {
    for (let view = self; view; view = kit.data(view).parent)
      if (view === args(Argument.First)) return 1;
    return 0;
  });
  method(VIEW, false, "endEditing:", async (self, args) => {
    const force = !!(args(Argument.First) & BOOL_MASK);
    for (const view of subtree(self)) {
      if (!truthy(await send(view, "isFirstResponder"))) continue;
      if (truthy(await send(view, "resignFirstResponder"))) return 1;
      if (!force) return 0;
      if (ctx.state.firstResponder === view) ctx.state.firstResponder = 0;
      return 1;
    }
    return 0;
  });
  method(VIEW, false, "setGestureRecognizers:", async (self, args) => {
    const gestures = services.gestures.get();
    for (const recognizer of gestures.attached(self)) await gestures.detach(self, recognizer);
    const next = args(Argument.First);
    for (const recognizer of next ? collections.items(next) : [])
      await gestures.attach(self, recognizer);
  });
  stored.install(
    VIEW,
    STRING_PROPERTIES.map((name) => ({ kind: "object", name, copy: true }) as const),
  );
  stored.install(VIEW, [{ kind: "floats", name: "contentStretch", fallback: [0, 0, 1, 1] }]);
  method(VIEW, false, "tintAdjustmentMode", (self) => {
    for (let view = self; view; view = kit.data(view).parent) {
      const mode = stored.get(view, "tintAdjustmentMode");
      if (mode !== TintAdjustment.Automatic) return mode;
    }
    return TintAdjustment.Normal;
  });
  method(VIEW, false, "setTintAdjustmentMode:", async (self, args) => {
    stored.set(self, "tintAdjustmentMode", args(Argument.First));
    for (const view of subtree(self)) await send(view, "tintColorDidChange", [], true);
  });
  // Repeating and delayed starts are not modelled by the animation groups.
  for (const selector of [
    "setAnimationRepeatAutoreverses:",
    "setAnimationRepeatCount:",
    "setAnimationStartDate:",
  ])
    method(VIEW, true, selector, () => undefined);
  installConstraintStubs(ctx);
  installMotionEffects(ctx);
}
