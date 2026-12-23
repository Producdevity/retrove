import { floatBits, WORD_BYTES } from "../../abi/scalars";
import type { ObjcCore } from "../../objc/core";
import { Argument } from "../../objc/host";
import type { ServiceHost } from "../../services/host";
import { structureMethod, type Rectangle } from "../host";
import { CONTEXT_CLASS, type Transition, type Transitions } from "./modal-transitions";

const BOOL_MASK = 0xff;
const NOWHERE: Rectangle = [0, 0, 0, 0];
/** The keys of the two controllers, by the symbols that hold them. */
export const ControllerKey = {
  From: "UITransitionContextFromViewController",
  To: "UITransitionContextToViewController",
} as const;

/** The object an app's animator asks about a transition, and tells when it is over. */
export function installContext(
  host: ServiceHost,
  { registry, memory }: Pick<ObjcCore, "registry" | "memory">,
  transitions: Transitions,
): void {
  host.hostClass(CONTEXT_CLASS, "NSObject");
  const read = (selector: string, value: (transition: Transition) => number) =>
    host.method(CONTEXT_CLASS, false, selector, (self) => {
      const transition = transitions.running.get(self);
      return transition ? value(transition) : 0;
    });
  read("containerView", ({ container }) => container);
  read("isAnimated", () => 1);
  read("isInteractive", ({ interactive }) => Number(interactive));
  read("transitionWasCancelled", ({ cancelled }) => Number(cancelled));
  read("presentationStyle", ({ style }) => style);
  host.method(CONTEXT_CLASS, false, "viewControllerForKey:", (self, args) => {
    const transition = transitions.running.get(self),
      key = args(Argument.First) ? host.text(args(Argument.First)) : "";
    if (key === ControllerKey.From) return transition?.from ?? 0;
    return key === ControllerKey.To ? (transition?.to ?? 0) : 0;
  });
  const frame = (selector: string, at: (transition: Transition) => number) =>
    registry.method(
      CONTEXT_CLASS,
      false,
      selector,
      structureMethod((self, args, destination) => {
        const transition = transitions.running.get(self);
        const known = transition && at(transition) === args(Argument.First);
        for (const [index, value] of (known ? transition.bounds : NOWHERE).entries())
          memory.write(destination + index * WORD_BYTES, floatBits(value));
      }),
    );
  // The controller that leaves has no place after the transition, nor the other one before it.
  frame("initialFrameForViewController:", ({ from }) => from);
  frame("finalFrameForViewController:", ({ to }) => to);
  host.method(CONTEXT_CLASS, false, "updateInteractiveTransition:", () => undefined);
  const settle = (selector: string, cancelled: boolean) =>
    host.method(CONTEXT_CLASS, false, selector, (self) => {
      const transition = transitions.running.get(self);
      if (!transition) return;
      transition.interactive = false;
      transition.cancelled = cancelled;
    });
  settle("finishInteractiveTransition", false);
  settle("cancelInteractiveTransition", true);
  host.method(CONTEXT_CLASS, false, "completeTransition:", (self, args) =>
    transitions.complete(self, (args(Argument.First) & BOOL_MASK) !== 0),
  );
}
