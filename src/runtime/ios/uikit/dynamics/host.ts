import type { SkHost } from "../../spritekit/host";
import type { Animator } from "./animator";
import { Behavior } from "./behaviors";

export const DynamicsClass = {
  Animator: "UIDynamicAnimator",
  Behavior: "UIDynamicBehavior",
  Gravity: "UIGravityBehavior",
  Collision: "UICollisionBehavior",
  Item: "UIDynamicItemBehavior",
  Push: "UIPushBehavior",
  Snap: "UISnapBehavior",
  Attachment: "UIAttachmentBehavior",
} as const;

type Kind<State extends Behavior> = abstract new (...args: never[]) => State;

/** The behaviors and animators of the app by their guest objects. */
export class Dynamics {
  readonly animators = new Map<number, Animator>();
  readonly #behaviors = new Map<number, Behavior>();
  constructor(readonly host: SkHost) {}

  animator(self: number): Animator {
    return (
      this.animators.get(self) ??
      this.host.invalid("A UIDynamicAnimator needs initWithReferenceView:")
    );
  }
  begin(state: Behavior): number {
    this.#behaviors.set(state.pointer, state);
    return state.pointer;
  }
  /** A behavior whose initializer has not run is an empty group. */
  behavior(self: number): Behavior {
    let state = this.#behaviors.get(self);
    if (!state) this.#behaviors.set(self, (state = new Behavior(self)));
    return state;
  }
  of<State extends Behavior>(self: number, kind: Kind<State>): State {
    const state = this.behavior(self);
    return state instanceof kind ? state : this.host.invalid("The behavior was not initialized");
  }
  forget(self: number): void {
    this.#behaviors.delete(self);
  }
  array(values: readonly number[]): number {
    return this.host.array(values);
  }
  addItem(state: Behavior, item: number): void {
    if (!item) this.host.invalid("A dynamic item must not be nil");
    if (!state.items.includes(item)) state.items.push(this.host.retain(item));
  }
  /** Lets go of an item, together with everything that is known by its address. */
  async removeItem(state: Behavior, item: number): Promise<void> {
    const index = state.items.indexOf(item);
    if (index < 0) return;
    state.items.splice(index, 1);
    state.forget(item);
    state.animator?.prune();
    await this.changed(state);
    await this.host.release(item);
  }
  /** Lets a running or resting animation notice that a behavior is different now. */
  async changed(state: Behavior): Promise<void> {
    await state.animator?.wake();
  }
}
