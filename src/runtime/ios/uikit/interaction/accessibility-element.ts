import { Argument } from "../../objc/host";
import type { UiContext } from "../touch/context";

const CLASS = "UIAccessibilityElement";

/**
 * UIAccessibilityElement: a virtual element a container exposes for something it draws itself.
 * The label, hint, value and traits come from NSObject's accessibility storage; elements are
 * accessible unless the app says otherwise.
 */
export function installAccessibilityElement(ctx: UiContext): void {
  const { method, hostClass, stored } = ctx;
  hostClass(CLASS, "NSObject");
  stored.install(CLASS, [
    { kind: "word", name: "accessibilityContainer" },
    { kind: "floats", name: "accessibilityFrame", fallback: [0, 0, 0, 0] },
    { kind: "object", name: "accessibilityIdentifier", copy: true },
    {
      kind: "word",
      name: "isAccessibilityElement",
      setters: ["setIsAccessibilityElement:"],
      fallback: 1,
    },
  ]);
  method(CLASS, false, "initWithAccessibilityContainer:", (self, args) => {
    stored.set(self, "accessibilityContainer", args(Argument.First));
    return self;
  });
  method(CLASS, false, "dealloc", (self) => ctx.deallocObject(self));
}
