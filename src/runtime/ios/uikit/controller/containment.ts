import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument } from "../../objc/host";
import type { UiContext } from "../touch/context";

const CONTROLLER = "UIViewController";
const BOOL_MASK = 0xff;
/** The words of the block parameters, after the two controllers and the aligned duration. */
const Transition = { Animations: 5, Completion: 6 } as const;

/** Child view controllers, and appearance transitions a container drives by hand. */
export function installContainment(ctx: UiContext): void {
  const { method, send, collections, autorelease, retain, releaseFromHost } = ctx;
  const tree = () => ctx.services.controllerTree.get();
  const refuse = (reason: string): never => {
    throw new GuestRaise(ExceptionName.InvalidArgument, reason);
  };
  method(CONTROLLER, false, "childViewControllers", (self) =>
    autorelease(collections.collection("NSArray", tree().children.get(self) ?? [])),
  );
  method(CONTROLLER, false, "addChildViewController:", async (self, args) => {
    const child = args(Argument.First);
    if (!child) refuse("Can't add a nil child view controller.");
    if (child === self) refuse("Can't add self as child view controller.");
    for (let owner = self; owner; owner = tree().parents.get(owner) ?? 0)
      if (owner === child) refuse("Can't add a parent view controller as its own child.");
    if (tree().parents.get(child) === self) return;
    if (tree().parents.has(child)) await send(child, "removeFromParentViewController");
    tree().movingToParent.add(child);
    try {
      await send(child, "willMoveToParentViewController:", [self]);
    } finally {
      tree().movingToParent.delete(child);
    }
    tree().parents.set(child, self);
    tree().children.set(self, [...(tree().children.get(self) ?? []), retain(child)]);
  });
  method(CONTROLLER, false, "removeFromParentViewController", async (self) => {
    const parent = tree().parents.get(self);
    if (!parent) return;
    tree().parents.delete(self);
    tree().children.set(
      parent,
      (tree().children.get(parent) ?? []).filter((child) => child !== self),
    );
    tree().movingFromParent.add(self);
    try {
      await send(self, "didMoveToParentViewController:", [0]);
    } finally {
      tree().movingFromParent.delete(self);
    }
    await releaseFromHost(self);
  });
  for (const selector of ["willMoveToParentViewController:", "didMoveToParentViewController:"])
    method(CONTROLLER, false, selector, () => undefined);
  for (const [selector, set] of [
    ["isBeingPresented", () => tree().beingPresented],
    ["isBeingDismissed", () => tree().beingDismissed],
    ["isMovingToParentViewController", () => tree().movingToParent],
    ["isMovingFromParentViewController", () => tree().movingFromParent],
  ] as const)
    method(CONTROLLER, false, selector, (self) => Number(set().has(self)));
  installAppearanceTransitions(ctx);
  installChildTransition(ctx);
}

function installAppearanceTransitions(ctx: UiContext): void {
  const { method, send } = ctx;
  const pending = new Map<number, { appearing: boolean; animated: number }>();
  method(CONTROLLER, false, "beginAppearanceTransition:animated:", async (self, args) => {
    const appearing = (args(Argument.First) & BOOL_MASK) !== 0;
    const animated = args(Argument.Second) & BOOL_MASK;
    pending.set(self, { appearing, animated });
    await send(self, appearing ? "viewWillAppear:" : "viewWillDisappear:", [animated], true);
  });
  method(CONTROLLER, false, "endAppearanceTransition", async (self) => {
    const transition = pending.get(self);
    if (!transition) return;
    pending.delete(self);
    await send(
      self,
      transition.appearing ? "viewDidAppear:" : "viewDidDisappear:",
      [transition.animated],
      true,
    );
  });
}

function installChildTransition(ctx: UiContext): void {
  const { method, send, callBlock, kit } = ctx;
  const tree = () => ctx.services.controllerTree.get();
  method(
    CONTROLLER,
    false,
    "transitionFromViewController:toViewController:duration:options:animations:completion:",
    async (self, args) => {
      const from = args(Argument.First),
        to = args(Argument.Second);
      const children = tree().children.get(self) ?? [];
      if (!children.includes(from) || !children.includes(to))
        throw new GuestRaise(
          ExceptionName.InvalidArgument,
          "Children view controllers must have this controller as their parent.",
        );
      const fromView = Number(await send(from, "view")),
        toView = Number(await send(to, "view"));
      const container = kit.data(fromView).parent;
      const frame = kit.data(fromView).frame;
      kit.setFrame(toView, [...frame]);
      await send(from, "viewWillDisappear:", [0], true);
      await send(to, "viewWillAppear:", [0], true);
      if (container) await send(container, "insertSubview:aboveSubview:", [toView, fromView]);
      await send(fromView, "removeFromSuperview");
      const animations = args(Transition.Animations),
        completion = args(Transition.Completion);
      if (animations) await callBlock(animations, []);
      await send(from, "viewDidDisappear:", [0], true);
      await send(to, "viewDidAppear:", [0], true);
      if (completion) await callBlock(completion, [1]);
    },
  );
}
