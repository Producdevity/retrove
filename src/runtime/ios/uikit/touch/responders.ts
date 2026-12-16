import type { UiContext } from "./context";

const CLASS = "UIResponder";

/** UIResponder's first-responder state; text fields answer from the page's focused input instead. */
export function installFirstResponder(ctx: UiContext): void {
  const { method, state, send } = ctx;
  method(CLASS, false, "nextResponder", () => 0);
  method(CLASS, false, "canBecomeFirstResponder", () => 0);
  method(CLASS, false, "canResignFirstResponder", () => 1);
  method(CLASS, false, "isFirstResponder", (self) => Number(state.firstResponder === self));
  method(CLASS, false, "becomeFirstResponder", async (self) => {
    const current = state.firstResponder;
    if (current === self) return 1;
    if (!(await send(self, "canBecomeFirstResponder"))) return 0;
    if (current && !(await send(current, "resignFirstResponder"))) return 0;
    state.firstResponder = self;
    return 1;
  });
  method(CLASS, false, "resignFirstResponder", async (self) => {
    if (state.firstResponder !== self) return 1;
    if (!(await send(self, "canResignFirstResponder"))) return 0;
    state.firstResponder = 0;
    return 1;
  });
}
