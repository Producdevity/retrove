import type { FoundationHost } from "../../objc/host";

export const TransitionSymbols = {
  _kCATransitionFade: "fade",
  _kCATransitionMoveIn: "moveIn",
  _kCATransitionPush: "push",
  _kCATransitionReveal: "reveal",
  _kCATransitionFromRight: "fromRight",
  _kCATransitionFromLeft: "fromLeft",
  _kCATransitionFromTop: "fromTop",
  _kCATransitionFromBottom: "fromBottom",
} as const;
const TRANSITION_CLASS = "CATransition";
type TransitionHost = Pick<
  FoundationHost,
  | "hostClass"
  | "method"
  | "alloc"
  | "destroy"
  | "retain"
  | "release"
  | "autorelease"
  | "string"
  | "text"
>;

/**
 * CATransition objects. A transition added to a layer keeps CAAnimation's timing and delegate
 * callbacks; the visual effect is not drawn.
 */
export function installTransitions(host: TransitionHost): void {
  host.hostClass(TRANSITION_CLASS, "CAAnimation");
  const fields = new Map<number, Map<string, string>>();
  const field = (self: number) => {
    let value = fields.get(self);
    if (!value) fields.set(self, (value = new Map<string, string>()));
    return value;
  };
  for (const [getter, setter, initial] of [
    ["type", "setType:", TransitionSymbols._kCATransitionFade],
    ["subtype", "setSubtype:", ""],
  ] as const) {
    host.method(TRANSITION_CLASS, false, getter, (self) => {
      const value = fields.get(self)?.get(getter) ?? initial;
      return value ? host.string(value) : 0;
    });
    host.method(TRANSITION_CLASS, false, setter, (self, args) => {
      if (args(0)) field(self).set(getter, host.text(args(0)));
      else field(self).delete(getter);
    });
  }
}
