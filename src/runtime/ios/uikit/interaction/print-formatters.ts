import { Argument } from "../../objc/host";
import { classPointer, type UiContext } from "../touch/context";

const BASE = "UIPrintFormatter";
const SIMPLE = "UISimpleTextPrintFormatter";
const MARKUP = "UIMarkupTextPrintFormatter";
const VIEW_FORMATTER = "UIViewPrintFormatter";
const VIEW = "UIView";

/** What a print formatter prints: plain or attributed text, markup or a view. */
export function installPrintFormatters(ctx: UiContext): void {
  const { method, hostClass, stored, send } = ctx;
  hostClass(SIMPLE, BASE);
  hostClass(MARKUP, BASE);
  hostClass(VIEW_FORMATTER, BASE);
  stored.install(SIMPLE, [
    { kind: "object", name: "text", copy: true },
    { kind: "object", name: "attributedText", copy: true },
    { kind: "object", name: "font" },
    { kind: "object", name: "color" },
    { kind: "word", name: "textAlignment" },
  ]);
  stored.install(MARKUP, [{ kind: "object", name: "markupText", copy: true }]);
  stored.install(VIEW_FORMATTER, [{ kind: "object", name: "view", setters: [] }]);
  for (const [className, selector, setter] of [
    [SIMPLE, "initWithText:", "setText:"],
    [SIMPLE, "initWithAttributedText:", "setAttributedText:"],
    [MARKUP, "initWithMarkupText:", "setMarkupText:"],
  ] as const)
    method(className, false, selector, async (self, args) => {
      await send(self, setter, [args(Argument.First)]);
      return self;
    });
  method(VIEW, false, "viewPrintFormatter", async (self) => {
    const formatter = ctx.alloc(classPointer(ctx.names, VIEW_FORMATTER));
    await stored.hold(formatter, "view", self);
    return ctx.autorelease(formatter);
  });
  method(VIEW, false, "drawRect:forViewPrintFormatter:", (self, args) =>
    send(self, "drawRect:", [
      args(Argument.First),
      args(Argument.Second),
      args(Argument.Third),
      args(Argument.Fourth),
    ]),
  );
}
