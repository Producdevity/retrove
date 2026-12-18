import { doubleBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { truthy } from "./gesture/arbitration";
import { classPointer, type UiContext } from "./touch/context";

const EVENT = "UIEvent";
const TOUCH = "UITouch";
const RESPONDER = "UIResponder";
const APPLICATION = "UIApplication";
const WINDOW = "UIWindow";
const UIEventTypeTouches = 0;
const UIEventSubtypeNone = 0;
const ACTION_ARGUMENTS_WITH_EVENT = 2;
/** The editing and styling actions UIResponder declares and leaves to its subclasses. */
const RESPONDER_ACTIONS = [
  "cut:",
  "copy:",
  "paste:",
  "delete:",
  "select:",
  "selectAll:",
  "toggleBoldface:",
  "toggleItalics:",
  "toggleUnderline:",
  "increaseSize:",
  "decreaseSize:",
  "makeTextWritingDirectionLeftToRight:",
  "makeTextWritingDirectionRightToLeft:",
  "motionBegan:withEvent:",
  "motionEnded:withEvent:",
  "motionCancelled:withEvent:",
  "remoteControlReceivedWithEvent:",
  "reloadInputViews",
] as const;
/** Properties a plain responder leaves nil: no input views, key commands, undo or input modes. */
const NIL_PROPERTIES = [
  "inputView",
  "inputAccessoryView",
  "keyCommands",
  "textInputMode",
  "textInputContextIdentifier",
  "undoManager",
] as const;

/** UIEvent and UITouch details, event routing through sendEvent:, and UIResponder's actions. */
export function installEvents(ctx: UiContext): void {
  const { method, state, collections, autorelease, send, helpers, selectorName } = ctx;
  method(EVENT, false, "type", () => UIEventTypeTouches);
  method(EVENT, false, "subtype", () => UIEventSubtypeNone);
  method(EVENT, false, "timestamp", (self) => {
    const touches = state.collections.get(state.eventTouches.get(self) ?? 0) ?? [];
    return doubleBits(
      Math.max(0, ...touches.map((pointer) => state.touches.get(pointer)?.time ?? 0)),
    );
  });
  method(EVENT, false, "touchesForGestureRecognizer:", (self, args) => {
    const all = state.collections.get(state.eventTouches.get(self) ?? 0) ?? [];
    const matching = all.filter((pointer) =>
      state.touches.get(pointer)?.recognizers.includes(args(Argument.First)),
    );
    return matching.length ? autorelease(collections.collection("NSSet", matching)) : 0;
  });
  method(TOUCH, false, "gestureRecognizers", (self) =>
    autorelease(collections.collection("NSArray", state.touches.get(self)?.recognizers ?? [])),
  );
  method(APPLICATION, false, "sendEvent:", async (_, args) => {
    const delivery = state.deliveries.get(args(Argument.First));
    if (delivery) await send(delivery.window, "sendEvent:", [args(Argument.First)]);
  });
  method(WINDOW, false, "sendEvent:", async (_, args) => {
    const event = args(Argument.First);
    const delivery = state.deliveries.get(event);
    if (delivery) await send(delivery.target, delivery.selector, [delivery.changed, event]);
  });
  method(APPLICATION, false, "sendAction:to:from:forEvent:", async (_, args) => {
    const action = args(Argument.First);
    const name = selectorName(action);
    const arity = name.split(":").length - 1;
    const payload = [args(Argument.Third), args(Argument.Fourth)].slice(0, arity);
    let target = args(Argument.Second);
    if (!target) {
      for (
        let next = state.firstResponder;
        next;
        next = Number(await send(next, "nextResponder", [], true))
      ) {
        if (helpers.responds(next, name)) {
          target = next;
          break;
        }
      }
    }
    if (!target || !helpers.responds(target, name) || arity > ACTION_ARGUMENTS_WITH_EVENT) return 0;
    await send(target, name, payload);
    return 1;
  });
  installResponderActions(ctx);
}

function installResponderActions(ctx: UiContext): void {
  const { method, send, selectorName } = ctx;
  for (const selector of RESPONDER_ACTIONS) method(RESPONDER, false, selector, () => undefined);
  for (const property of NIL_PROPERTIES) method(RESPONDER, false, property, () => 0);
  method(RESPONDER, true, "clearTextInputContextIdentifier:", () => undefined);
  method(RESPONDER, false, "canPerformAction:withSender:", async (self, args) => {
    const name = selectorName(args(Argument.First));
    const own = ctx.lookup(ctx.read(self), name);
    if (own && own !== ctx.lookup(classPointer(ctx.names, RESPONDER), name)) return 1;
    const next = Number(await send(self, "nextResponder", [], true));
    return next
      ? Number(
          truthy(
            await send(next, "canPerformAction:withSender:", [
              args(Argument.First),
              args(Argument.Second),
            ]),
          ),
        )
      : 0;
  });
  method(RESPONDER, false, "targetForAction:withSender:", async (self, args) => {
    const action = [args(Argument.First), args(Argument.Second)];
    if (truthy(await send(self, "canPerformAction:withSender:", action))) return self;
    const next = Number(await send(self, "nextResponder", [], true));
    return next ? send(next, "targetForAction:withSender:", action) : 0;
  });
}
