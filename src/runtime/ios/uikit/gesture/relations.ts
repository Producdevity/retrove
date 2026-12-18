import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument } from "../../objc/host";
import { pointMethod } from "../touch/helpers";
import type { UiContext } from "../touch/context";
import type { Gestures } from "./gestures";

const BASE = "UIGestureRecognizer";
const YES = 1;
const NO = 0;
const NO_OP_TOUCH_SELECTORS = [
  "touchesBegan:withEvent:",
  "touchesMoved:withEvent:",
  "touchesEnded:withEvent:",
  "touchesCancelled:withEvent:",
  "ignoreTouch:forEvent:",
  "reset",
] as const;

/** How recognizers depend on one another, and the hooks a subclass overrides. */
export function installRelations(ctx: UiContext, gestures: Gestures): void {
  const { method } = ctx;
  method(BASE, false, "requireGestureRecognizerToFail:", (self, args) => {
    const other = args(Argument.First);
    if (other && other !== self) gestures.get(self).requires.add(other);
  });
  method(BASE, false, "initWithCoder:", (self) => self);
  for (const selector of ["canPreventGestureRecognizer:", "canBePreventedByGestureRecognizer:"])
    method(BASE, false, selector, () => YES);
  for (const selector of [
    "shouldRequireFailureOfGestureRecognizer:",
    "shouldBeRequiredToFailByGestureRecognizer:",
  ])
    method(BASE, false, selector, () => NO);
  for (const selector of NO_OP_TOUCH_SELECTORS) method(BASE, false, selector, () => undefined);
  method(
    BASE,
    false,
    "locationOfTouch:inView:",
    pointMethod(ctx, (self, args) => {
      const index = args(Argument.First);
      const point = gestures.fingers(self)[index];
      if (!point)
        throw new GuestRaise(
          ExceptionName.Range,
          `touch index ${index} beyond bounds for ${gestures.fingers(self).length} touches`,
        );
      return ctx.geo.convertPoint(point, ctx.state.window, args(Argument.Second));
    }),
  );
}
