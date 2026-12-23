import { floatBits } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { setterName } from "../../objc/instance-values";
import { flag, float, floatsMethod, pointArgument } from "../../spritekit/host";
import type { Point } from "../touch/view-data";
import type { Direction } from "./behaviors";
import {
  Behavior,
  GravityBehavior,
  ItemBehavior,
  type Motion,
  PushBehavior,
  SnapBehavior,
} from "./behaviors";
import { type Dynamics, DynamicsClass } from "./host";

const { Behavior: BEHAVIOR, Gravity, Item, Push, Snap } = DynamicsClass;
/** UIPushBehaviorModeInstantaneous. */
const INSTANTANEOUS = 1;

/** UIDynamicBehavior: groups, the action block and the way to the animator. */
export function installBehaviors(dynamics: Dynamics): void {
  const { host } = dynamics;
  host.hostClass(BEHAVIOR, "NSObject");
  const method = (selector: string, body: HostMethod) =>
    host.method(BEHAVIOR, false, selector, body);
  method("init", (self) => dynamics.begin(new Behavior(self)));
  method("childBehaviors", (self) =>
    dynamics.array(dynamics.behavior(self).children.map(({ pointer }) => pointer)),
  );
  method("dynamicAnimator", (self) => dynamics.behavior(self).animator?.pointer ?? 0);
  method("willMoveToAnimator:", () => undefined);
  method("addChildBehavior:", async (self, args) => {
    const parent = dynamics.behavior(self),
      child = dynamics.behavior(args(Argument.First));
    if (parent.children.includes(child)) return;
    if (child.parent || child.owner) host.invalid("The behavior is already part of another one");
    host.retain(child.pointer);
    child.parent = parent;
    parent.children.push(child);
    const { animator } = parent;
    if (animator) await tellMoving(dynamics, child, animator.pointer);
    await dynamics.changed(parent);
  });
  method("removeChildBehavior:", async (self, args) => {
    const parent = dynamics.behavior(self),
      child = dynamics.behavior(args(Argument.First)),
      index = parent.children.indexOf(child);
    if (index < 0) return;
    if (parent.animator) await tellMoving(dynamics, child, 0);
    parent.children.splice(index, 1);
    child.parent = undefined;
    await dynamics.changed(parent);
    await host.release(child.pointer);
  });
  method("action", (self) => dynamics.behavior(self).action);
  method("setAction:", async (self, args) => {
    const state = dynamics.behavior(self),
      old = state.action,
      block = args(Argument.First);
    state.action = block ? await host.copyBlock(block) : 0;
    if (old) await host.releaseBlock(old);
  });
  method("dealloc", async (self) => {
    const { children, items, action } = dynamics.behavior(self);
    dynamics.forget(self);
    for (const child of children) child.parent = undefined;
    for (const held of [...children.map(({ pointer }) => pointer), ...items])
      await host.release(held);
    if (action) await host.releaseBlock(action);
    host.destroy(self);
  });
}
/** Tells a behavior and everything in it which animator it is about to belong to. */
export async function tellMoving(
  { host }: Dynamics,
  behavior: Behavior,
  animator: number,
): Promise<void> {
  for (const { pointer } of [...behavior])
    await host.send(pointer, "willMoveToAnimator:", [animator]);
}

/** `items`, `addItem:`, `removeItem:` and the initializers of a behavior that takes any items. */
export function installItems(
  dynamics: Dynamics,
  className: string,
  make: (self: number, mode: number) => Behavior,
  initializer = "initWithItems:",
): void {
  const { host } = dynamics;
  host.hostClass(className, BEHAVIOR);
  host.method(className, false, "init", (self) => dynamics.begin(make(self, 0)));
  host.method(className, false, initializer, (self, args) => {
    const state = make(self, args(Argument.Second)),
      items = args(Argument.First);
    if (items) for (const item of host.items(items)) dynamics.addItem(state, item);
    return dynamics.begin(state);
  });
  host.method(className, false, "items", (self) => dynamics.array(dynamics.behavior(self).items));
  host.method(className, false, "addItem:", async (self, args) => {
    const state = dynamics.behavior(self);
    dynamics.addItem(state, args(Argument.First));
    await dynamics.changed(state);
  });
  host.method(className, false, "removeItem:", async (self, args) => {
    const state = dynamics.behavior(self),
      item = args(Argument.First),
      index = state.items.indexOf(item);
    if (index < 0) return;
    state.items.splice(index, 1);
    await dynamics.changed(state);
    await host.release(item);
  });
}

/** `angle`, `magnitude` and the vector of a gravity or a push. */
function installDirection(
  dynamics: Dynamics,
  className: string,
  vector: string,
  of: (self: number) => Behavior & { readonly force: Direction },
): void {
  const { host } = dynamics;
  const change = (selector: string, set: (force: Direction, values: number[]) => void) =>
    host.method(className, false, selector, async (self, args) => {
      const state = of(self);
      set(state.force, [float(args, 0), float(args, 1)]);
      await dynamics.changed(state);
    });
  floatsMethod(host, className, false, vector, (self) => of(self).force.vector);
  host.method(className, false, "angle", (self) => floatBits(of(self).force.angle));
  host.method(className, false, "magnitude", (self) => floatBits(of(self).force.magnitude));
  change(setterName(vector), (force, [x = 0, y = 0]) => force.aim([x, y]));
  change("setAngle:", (force, [angle = 0]) => force.set(angle, force.magnitude));
  change("setMagnitude:", (force, [magnitude = 0]) =>
    force.set(magnitude === 0 ? 0 : force.angle, magnitude),
  );
  change("setAngle:magnitude:", (force, [angle = 0, magnitude = 0]) => force.set(angle, magnitude));
}

export function installForces(dynamics: Dynamics): void {
  const { host } = dynamics;
  installItems(dynamics, Gravity, (self) => new GravityBehavior(self));
  installDirection(dynamics, Gravity, "gravityDirection", (self) =>
    dynamics.of(self, GravityBehavior),
  );
  installItems(
    dynamics,
    Push,
    (self, mode) => new PushBehavior(self, mode === INSTANTANEOUS),
    "initWithItems:mode:",
  );
  const push = (self: number) => dynamics.of(self, PushBehavior);
  installDirection(dynamics, Push, "pushDirection", push);
  host.method(Push, false, "mode", (self) => Number(push(self).instant));
  host.method(Push, false, "active", (self) => Number(push(self).active));
  host.method(Push, false, "setActive:", async (self, args) => {
    push(self).active = flag(args, 0);
    await dynamics.changed(push(self));
  });
  floatsMethod(
    host,
    Push,
    false,
    "targetOffsetFromCenterForItem:",
    (self, args) => push(self).offsets.get(args(Argument.First)) ?? [0, 0],
  );
  host.method(Push, false, "setTargetOffsetFromCenter:forItem:", async (self, args) => {
    push(self).offsets.set(args(Argument.Third), pointArgument(args));
    await dynamics.changed(push(self));
  });
}

export function installSnap(dynamics: Dynamics): void {
  const { host } = dynamics;
  host.hostClass(Snap, BEHAVIOR);
  host.method(Snap, false, "initWithItem:snapToPoint:", (self, args) => {
    const state = new SnapBehavior(self, pointArgument(args, 1));
    dynamics.addItem(state, args(Argument.First));
    return dynamics.begin(state);
  });
  const snap = (self: number) => dynamics.of(self, SnapBehavior);
  installFloats(dynamics, Snap, snap, ["damping"]);
}

/** Floats that change how an animation goes on. */
export function installFloats<Name extends string, State extends Behavior & Record<Name, number>>(
  dynamics: Dynamics,
  className: string,
  of: (self: number) => State,
  names: readonly Name[],
): void {
  const { host } = dynamics;
  for (const name of names) {
    host.method(className, false, name, (self) => floatBits(of(self)[name]));
    host.method(className, false, setterName(name), async (self, args) => {
      const state = of(self);
      Object.assign(state, { [name]: float(args, 0) });
      await dynamics.changed(state);
    });
  }
}

export function installMaterials(dynamics: Dynamics): void {
  const { host } = dynamics;
  installItems(dynamics, Item, (self) => new ItemBehavior(self));
  const material = (self: number) => dynamics.of(self, ItemBehavior);
  installFloats(dynamics, Item, material, [
    "elasticity",
    "friction",
    "density",
    "resistance",
    "angularResistance",
  ]);
  host.method(Item, false, "allowsRotation", (self) => Number(material(self).allowsRotation));
  host.method(Item, false, "setAllowsRotation:", async (self, args) => {
    material(self).allowsRotation = flag(args, 0);
    await dynamics.changed(material(self));
  });
  const add = (selector: string, item: number, motion: (args: Point) => Partial<Motion>) =>
    host.method(Item, false, selector, async (self, args) => {
      const state = material(self),
        target = args(item);
      if (!state.items.includes(target)) return;
      const { x = 0, y = 0, spin = 0 } = motion([float(args, 0), float(args, 1)]);
      const old = state.pending.get(target) ?? { x: 0, y: 0, spin: 0 };
      state.pending.set(target, { x: old.x + x, y: old.y + y, spin: old.spin + spin });
      await dynamics.changed(state);
    });
  add("addLinearVelocity:forItem:", Argument.Third, ([x, y]) => ({ x, y }));
  add("addAngularVelocity:forItem:", Argument.Second, ([spin]) => ({ spin }));
  const motion = (state: ItemBehavior, item: number): Motion => {
    const body = state.animator?.body(item),
      pending = state.pending.get(item);
    return {
      x: (body?.velocityX ?? 0) + (pending?.x ?? 0),
      y: (body?.velocityY ?? 0) + (pending?.y ?? 0),
      spin: (body?.spin ?? 0) + (pending?.spin ?? 0),
    };
  };
  floatsMethod(host, Item, false, "linearVelocityForItem:", (self, args) => {
    const { x, y } = motion(material(self), args(Argument.First));
    return [x, y];
  });
  host.method(Item, false, "angularVelocityForItem:", (self, args) =>
    floatBits(motion(material(self), args(Argument.First)).spin),
  );
}
