import { rectangle } from "../../../graphics/core-graphics/path-shapes";
import { doubleBits, doubleFromBigInt, floatBits } from "../../abi/scalars";
import { Argument, type HostMethod, type HostResult } from "../../objc/host";
import { float, type SkHost } from "../../spritekit/host";
import { Animator, type AnimatorHost } from "./animator";
import { tellMoving } from "./behavior-bindings";
import type { Behavior, Boundary, CollisionBehavior } from "./behaviors";
import { Body, type Place } from "./body";
import { tellTouch } from "./contact-bindings";
import { type Dynamics, DynamicsClass } from "./host";

const CLASS = DynamicsClass.Animator;
const TARGET = "_UIDynamicAnimatorTarget";
const FRAME = "_dynamicsFrame:";
const ATTRIBUTES = "UICollectionViewLayoutAttributes";
const FRAMES_PER_SECOND = 60;
const FIRST_FRAME = 1 / FRAMES_PER_SECOND;
const POINT_FLOATS = 2;
const RECT_FLOATS = 4;
const TRANSFORM_FLOATS = 6;
/** UICollectionElementCategory. */
const Category = { Cell: 0, Supplementary: 1, Decoration: 2 } as const;

/** Runs an animator's frames from a display link that does not keep the animator alive. */
class FrameSource {
  #link = 0;
  #target = 0;
  #last: number | undefined;
  constructor(
    private readonly host: SkHost,
    private readonly targets: Map<number, FrameSource>,
    private readonly frame: (seconds: number) => Promise<void>,
  ) {}
  async run(running: boolean): Promise<void> {
    const { host } = this;
    if (running === Boolean(this.#link)) return;
    if (!running) {
      const link = this.#link,
        target = this.#target;
      this.#link = this.#target = 0;
      this.targets.delete(target);
      await host.send(link, "invalidate");
      await host.release(link);
      await host.release(target);
      return;
    }
    this.#last = undefined;
    this.#target = host.alloc(host.classNamed(TARGET));
    this.targets.set(this.#target, this);
    const link = await host.object(
      host.classNamed("CADisplayLink"),
      "displayLinkWithTarget:selector:",
      [this.#target, host.selector(FRAME)],
    );
    this.#link = host.retain(link);
    await host.send(link, "addToRunLoop:forMode:", [
      await host.object(host.classNamed("NSRunLoop"), "mainRunLoop"),
      host.string("kCFRunLoopCommonModes"),
    ]);
  }
  async tick(): Promise<void> {
    const time = seconds(await this.host.send(this.#link, "timestamp")),
      passed = this.#last === undefined ? FIRST_FRAME : time - this.#last;
    this.#last = time;
    await this.frame(Math.max(0, passed));
  }
}
const seconds = (value: HostResult): number =>
  typeof value === "bigint" ? doubleFromBigInt(value) : 0;

/** Reads and moves an animator's items through their own methods, as they may be any object. */
class ItemAccess {
  constructor(private readonly host: SkHost) {}
  async place(item: number): Promise<Place> {
    const { host } = this;
    const [x = 0, y = 0] = await host.floats(item, "center", [], POINT_FLOATS),
      bounds = await host.floats(item, "bounds", [], RECT_FLOATS),
      [a = 1, b = 0] = await host.floats(item, "transform", [], TRANSFORM_FLOATS);
    const [width = 0, height = 0] = bounds.slice(POINT_FLOATS);
    return { x, y, width, height, angle: Math.atan2(b, a) };
  }
  async move(body: Body): Promise<void> {
    const cosine = Math.cos(body.angle),
      sine = Math.sin(body.angle);
    await this.host.send(body.item, "setCenter:", [body.x, body.y].map(floatBits));
    const turn = [cosine, sine, -sine, cosine, 0, 0];
    await this.host.send(body.item, "setTransform:", turn.map(floatBits));
  }
}

function animatorHost(
  dynamics: Dynamics,
  items: ItemAccess,
  frames: () => FrameSource,
  animator: () => Animator,
): AnimatorHost {
  const { host } = dynamics;
  const bounds = async ({ insets }: CollisionBehavior): Promise<Boundary> => {
    const { view, layout } = animator().reference;
    let [x = 0, y = 0, width = 0, height = 0] = layout
      ? [0, 0, ...(await host.floats(layout, "collectionViewContentSize", [], POINT_FLOATS))]
      : await host.floats(view, "bounds", [], RECT_FLOATS);
    if (insets) {
      x += insets.left;
      y += insets.top;
      width -= insets.left + insets.right;
      height -= insets.top + insets.bottom;
    }
    return { identifier: 0, path: 0, segments: rectangle([x, y, width, height]) };
  };
  return {
    retain: (object) => host.retain(object),
    release: (object) => host.release(object),
    place: (item) => items.place(item),
    move: (body) => items.move(body),
    bounds,
    touched: (collision, touch) => tellTouch(dynamics, collision, touch),
    act: async ({ action }: Behavior) => {
      // The action may replace itself while it runs.
      const block = await host.copyBlock(action);
      try {
        await host.callBlock(block, []);
      } finally {
        await host.releaseBlock(block);
      }
    },
    moved: async () => {
      const { layout } = animator().reference;
      if (layout) await host.send(layout, "invalidateLayout");
    },
    run: async (running) => {
      const { delegate, pointer } = animator();
      const selector = running ? "dynamicAnimatorWillResume:" : "dynamicAnimatorDidPause:";
      if (delegate) await host.send(delegate, selector, [pointer], true);
      // The delegate may have changed that.
      await frames().run(animator().running);
    },
  };
}

export function installAnimators(dynamics: Dynamics): void {
  const { host } = dynamics,
    targets = new Map<number, FrameSource>(),
    sources = new Map<number, FrameSource>(),
    items = new ItemAccess(host);
  host.hostClass(TARGET, "NSObject");
  host.method(TARGET, false, FRAME, (self) => targets.get(self)?.tick());
  host.hostClass(CLASS, "NSObject");
  const method = (selector: string, body: HostMethod) => host.method(CLASS, false, selector, body);
  const begin = (self: number, reference: Animator["reference"]): number => {
    const source = new FrameSource(host, targets, (passed) => animator.frame(passed)),
      access = animatorHost(
        dynamics,
        items,
        () => source,
        () => animator,
      ),
      animator: Animator = new Animator(self, reference, access);
    sources.set(self, source);
    dynamics.animators.set(self, animator);
    return self;
  };
  method("init", (self) => begin(self, { view: 0, layout: 0 }));
  method("initWithReferenceView:", (self, args) =>
    begin(self, { view: args(Argument.First), layout: 0 }),
  );
  method("initWithCollectionViewLayout:", (self, args) =>
    begin(self, { view: 0, layout: args(Argument.First) }),
  );
  method("referenceView", async (self) => {
    const { view, layout } = dynamics.animator(self).reference;
    return layout ? host.object(layout, "collectionView") : view;
  });
  method("delegate", (self) => dynamics.animator(self).delegate);
  method("setDelegate:", (self, args) => {
    dynamics.animator(self).delegate = args(Argument.First);
  });
  method("isRunning", (self) => Number(dynamics.animator(self).running));
  method("elapsedTime", (self) => doubleBits(dynamics.animator(self).elapsed));
  method("updateItemUsingCurrentState:", (self, args) =>
    dynamics.animator(self).replace(args(Argument.First)),
  );
  const drop = async (animator: Animator): Promise<void> => {
    for (const behavior of animator.behaviors.splice(0)) {
      behavior.owner = undefined;
      await host.release(behavior.pointer);
    }
  };
  method("dealloc", async (self) => {
    const animator = dynamics.animators.get(self);
    dynamics.animators.delete(self);
    await sources.get(self)?.run(false);
    sources.delete(self);
    if (animator) await drop(animator);
    animator?.close();
    host.destroy(self);
  });
  installMembership(dynamics, method);
  installLookups(dynamics, method);
}

function installMembership(
  dynamics: Dynamics,
  method: (selector: string, body: HostMethod) => void,
): void {
  const { host } = dynamics;
  method("behaviors", (self) =>
    dynamics.array(dynamics.animator(self).behaviors.map(({ pointer }) => pointer)),
  );
  method("addBehavior:", async (self, args) => {
    const animator = dynamics.animator(self),
      behavior = dynamics.behavior(args(Argument.First));
    if (animator.behaviors.includes(behavior)) return;
    if (behavior.parent || behavior.owner)
      host.invalid("The behavior already belongs to an animator or to another behavior");
    await tellMoving(dynamics, behavior, self);
    host.retain(behavior.pointer);
    behavior.owner = animator;
    animator.behaviors.push(behavior);
    await animator.wake();
  });
  const remove = async (animator: Animator, behavior: Behavior): Promise<void> => {
    if (!animator.behaviors.includes(behavior)) return;
    await tellMoving(dynamics, behavior, 0);
    const index = animator.behaviors.indexOf(behavior);
    // Its own answer to that message may have removed it.
    if (index < 0) return;
    animator.behaviors.splice(index, 1);
    behavior.owner = undefined;
    animator.prune();
    await animator.wake();
    await host.release(behavior.pointer);
  };
  method("removeBehavior:", (self, args) =>
    remove(dynamics.animator(self), dynamics.behavior(args(Argument.First))),
  );
  method("removeAllBehaviors", async (self) => {
    const animator = dynamics.animator(self);
    for (const behavior of [...animator.behaviors]) await remove(animator, behavior);
  });
}

function installLookups(
  dynamics: Dynamics,
  method: (selector: string, body: HostMethod) => void,
): void {
  const { host } = dynamics,
    access = new ItemAccess(host);
  const items = (animator: Animator): number[] => [
    ...new Set(animator.all.flatMap((behavior) => behavior.items)),
  ];
  method("itemsInRect:", async (self, args) => {
    const [x, y, width, height] = [0, 1, 1 + 1, 1 + 1 + 1].map((index) => float(args, index)),
      animator = dynamics.animator(self),
      found: number[] = [];
    if (x === undefined || y === undefined || width === undefined || height === undefined) return 0;
    for (const item of items(animator)) {
      const body = animator.body(item) ?? new Body(item, 0, await access.place(item));
      const [left, top, right, bottom] = body.frame;
      if (left < x + width && right > x && top < y + height && bottom > y) found.push(item);
    }
    return dynamics.array(found);
  });
  const attributes = async (
    self: number,
    category: number,
    path: number,
    kind = 0,
  ): Promise<number> => {
    for (const item of items(dynamics.animator(self))) {
      if (!host.isKind(item, ATTRIBUTES)) continue;
      if ((await host.object(item, "representedElementCategory")) !== category) continue;
      const own = await host.object(item, "representedElementKind");
      if (kind && !(await host.send(own, "isEqual:", [kind]))) continue;
      if (await host.send(await host.object(item, "indexPath"), "isEqual:", [path])) return item;
    }
    return 0;
  };
  method("layoutAttributesForCellAtIndexPath:", (self, args) =>
    attributes(self, Category.Cell, args(Argument.First)),
  );
  method("layoutAttributesForSupplementaryViewOfKind:atIndexPath:", (self, args) =>
    attributes(self, Category.Supplementary, args(Argument.Second), args(Argument.First)),
  );
  method("layoutAttributesForDecorationViewOfKind:atIndexPath:", (self, args) =>
    attributes(self, Category.Decoration, args(Argument.Second), args(Argument.First)),
  );
}
