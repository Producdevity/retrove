import { doubleFromBigInt, floatBits, floatFromBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import type { ServiceHost } from "../../services/host";
import type { Transitions } from "./modal-transitions";

const CLASS = "UIPercentDrivenInteractiveTransition";
interface Interaction {
  context: number;
  percent: number;
  speed: number;
  curve: number;
}

/**
 * A transition the player drives. Animations cannot be held at a point in time here, so the
 * views stay put while the finger moves, and the app's animation runs once it is finished.
 */
export function installPercentDriven(host: ServiceHost, transitions: Transitions): void {
  host.hostClass(CLASS, "NSObject");
  const interactions = new Map<number, Interaction>();
  const state = (self: number): Interaction => {
    let value = interactions.get(self);
    if (!value) interactions.set(self, (value = { context: 0, percent: 0, speed: 1, curve: 0 }));
    return value;
  };
  const running = (self: number) => transitions.running.get(state(self).context);
  host.method(CLASS, false, "startInteractiveTransition:", (self, args) => {
    Object.assign(state(self), { context: args(Argument.First), percent: 0 });
  });
  host.method(CLASS, false, "updateInteractiveTransition:", async (self, args) => {
    const value = state(self);
    value.percent = Math.min(1, Math.max(0, floatFromBits(args(Argument.First))));
    if (running(self))
      await host.send(value.context, "updateInteractiveTransition:", [floatBits(value.percent)]);
  });
  host.method(CLASS, false, "finishInteractiveTransition", async (self) => {
    const { context } = state(self),
      transition = running(self);
    if (!transition?.interactive) return;
    await host.send(context, "finishInteractiveTransition");
    await host.send(transition.animator, "animateTransition:", [context]);
  });
  host.method(CLASS, false, "cancelInteractiveTransition", async (self) => {
    const { context } = state(self);
    if (!running(self)?.interactive) return;
    await host.send(context, "cancelInteractiveTransition");
    await host.send(context, "completeTransition:", [0]);
  });
  host.method(CLASS, false, "duration", async (self) => {
    const transition = running(self);
    if (!transition) return floatBits(0);
    const seconds = await host.send(transition.animator, "transitionDuration:", [
      state(self).context,
    ]);
    return floatBits(typeof seconds === "bigint" ? doubleFromBigInt(seconds) : 0);
  });
  host.method(CLASS, false, "percentComplete", (self) => floatBits(state(self).percent));
  host.method(CLASS, false, "completionSpeed", (self) => floatBits(state(self).speed));
  host.method(CLASS, false, "setCompletionSpeed:", (self, args) => {
    state(self).speed = floatFromBits(args(Argument.First));
  });
  for (const selector of ["animationCurve", "completionCurve"])
    host.method(CLASS, false, selector, (self) => state(self).curve);
  host.method(CLASS, false, "setCompletionCurve:", (self, args) => {
    state(self).curve = args(Argument.First);
  });
  host.method(CLASS, false, "dealloc", (self) => {
    interactions.delete(self);
    host.destroy(self);
  });
}
