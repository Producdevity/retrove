import { callImplementation } from "../../objc/registrars";
import { classPointer, type UiContext } from "../touch/context";

const CLASS = "UIInputView";
const VIEW = "UIView";
const FRAME_WORDS = 4;
const STYLE = "inputViewStyle";

/** UIInputView: a view for custom keyboards, which records the style it was made with. */
export function installInputView(ctx: UiContext): void {
  const { method, hostClass, stored, names } = ctx;
  hostClass(CLASS, VIEW);
  stored.install(CLASS, [{ kind: "word", name: STYLE, setters: [] }]);
  method(CLASS, false, "initWithFrame:inputViewStyle:", async (self, args) => {
    const initializer = ctx.lookup(classPointer(names, VIEW), "initWithFrame:");
    const result = await callImplementation(initializer, self, args);
    const view = typeof result === "number" && result ? result : self;
    stored.set(view, STYLE, args(FRAME_WORDS));
    return view;
  });
}
