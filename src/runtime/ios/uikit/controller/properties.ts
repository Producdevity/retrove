import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument } from "../../objc/host";
import { truthy } from "../gesture/arbitration";
import { Orientation, initialOrientation, supportedOrientationMask } from "../screen";
import type { StoredRow } from "../stored-values";
import { classPointer, type UiContext } from "../touch/context";

const CONTROLLER = "UIViewController";
const BOOL_MASK = 0xff;
/** UIRectEdgeAll. */
const ALL_EDGES = 15;
/** UIStatusBarAnimationFade, UIKit's default for status bar changes. */
const FADE = 1;
/** UIBarButtonSystemItemEdit. */
const SYSTEM_EDIT = 2;
/** The default contentSizeForViewInPopover. */
const POPOVER_WIDTH = 320;
const POPOVER_HEIGHT = 1100;
const POPOVER_SIZE = [POPOVER_WIDTH, POPOVER_HEIGHT] as const;
const YES = 1;
const NO = 0;
const NIL = 0;
const EDIT_TOGGLE = "_toggleEditing:";

const ROWS: readonly StoredRow[] = [
  { kind: "word", name: "automaticallyAdjustsScrollViewInsets", fallback: YES },
  { kind: "word", name: "definesPresentationContext" },
  { kind: "word", name: "providesPresentationContextTransitionStyle" },
  { kind: "word", name: "modalInPopover", getter: "isModalInPopover" },
  { kind: "word", name: "modalPresentationCapturesStatusBarAppearance" },
  { kind: "word", name: "hidesBottomBarWhenPushed" },
  { kind: "word", name: "extendedLayoutIncludesOpaqueBars" },
  { kind: "word", name: "edgesForExtendedLayout", fallback: ALL_EDGES },
  { kind: "word", name: "transitioningDelegate" },
  { kind: "word", name: "restorationClass" },
  { kind: "object", name: "restorationIdentifier", copy: true },
  {
    kind: "object",
    name: "toolbarItems",
    setters: ["setToolbarItems:", "setToolbarItems:animated:"],
  },
  { kind: "floats", name: "preferredContentSize", fallback: [0, 0] },
  { kind: "floats", name: "contentSizeForViewInPopover", fallback: POPOVER_SIZE },
];
/** Callbacks UIViewController declares and leaves to subclasses. */
const NO_OPS = [
  "viewWillLayoutSubviews",
  "viewDidLayoutSubviews",
  "updateViewConstraints",
  "didReceiveMemoryWarning",
  "viewWillUnload",
  "viewDidUnload",
  "setNeedsStatusBarAppearanceUpdate",
  "applicationFinishedRestoringState",
  "encodeRestorableStateWithCoder:",
  "decodeRestorableStateWithCoder:",
  "prepareForSegue:sender:",
  "willRotateToInterfaceOrientation:duration:",
  "willAnimateRotationToInterfaceOrientation:duration:",
  "didRotateFromInterfaceOrientation:",
  "willAnimateFirstHalfOfRotationToInterfaceOrientation:duration:",
  "didAnimateFirstHalfOfRotationToInterfaceOrientation:",
  "willAnimateSecondHalfOfRotationFromInterfaceOrientation:duration:",
] as const;
/** Properties with no object behind them in a page: no storyboard, split view or search. */
const NIL_PROPERTIES = [
  "splitViewController",
  "storyboard",
  "searchDisplayController",
  "transitionCoordinator",
  "restorationParent",
  "objectRestorationClass",
  "rotatingHeaderView",
  "rotatingFooterView",
  "childViewControllerForStatusBarStyle",
  "childViewControllerForStatusBarHidden",
  "topLayoutGuide",
  "bottomLayoutGuide",
  "segueForUnwindingToViewController:fromViewController:identifier:",
  "viewControllerForUnwindSegueAction:fromViewController:withSender:",
] as const;
const ALWAYS_YES = [
  "shouldAutorotate",
  "shouldAutomaticallyForwardRotationMethods",
  "shouldAutomaticallyForwardAppearanceMethods",
  "automaticallyForwardAppearanceAndRotationMethodsToChildViewControllers",
  "shouldPerformSegueWithIdentifier:sender:",
] as const;
const ALWAYS_NO = [
  "prefersStatusBarHidden",
  "disablesAutomaticKeyboardDismissal",
  "canPerformUnwindSegueAction:fromViewController:withSender:",
] as const;

/** Flags, sizes and callbacks of UIViewController that an app sets or overrides. */
export function installControllerProperties(ctx: UiContext): void {
  const { method, stored, state } = ctx;
  stored.install(CONTROLLER, ROWS);
  for (const selector of NO_OPS) method(CONTROLLER, false, selector, () => undefined);
  for (const property of NIL_PROPERTIES) method(CONTROLLER, false, property, () => NIL);
  for (const selector of ALWAYS_YES) method(CONTROLLER, false, selector, () => YES);
  for (const selector of ALWAYS_NO) method(CONTROLLER, false, selector, () => NO);
  method(CONTROLLER, false, "isViewLoaded", (self) => Number(state.controllerViews.has(self)));
  method(CONTROLLER, false, "supportedInterfaceOrientations", () =>
    supportedOrientationMask(ctx.ipa.info),
  );
  method(CONTROLLER, false, "preferredInterfaceOrientationForPresentation", () =>
    initialOrientation(ctx.ipa.info),
  );
  method(CONTROLLER, false, "shouldAutorotateToInterfaceOrientation:", (_, args) =>
    Number(args(Argument.First) === Orientation.UIInterfaceOrientationPortrait),
  );
  method(CONTROLLER, true, "attemptRotationToDeviceOrientation", () => undefined);
  method(CONTROLLER, false, "preferredStatusBarStyle", () => NO);
  method(CONTROLLER, false, "preferredStatusBarUpdateAnimation", () => FADE);
  method(CONTROLLER, false, "performSegueWithIdentifier:sender:", (_, args) => {
    throw new GuestRaise(
      ExceptionName.InvalidArgument,
      `Receiver has no segue with identifier '${ctx.text(args(Argument.First))}'`,
    );
  });
  installEditing(ctx);
}

function installEditing(ctx: UiContext): void {
  const { method, stored, send, alloc } = ctx;
  method(CONTROLLER, false, "isEditing", (self) => stored.get(self, "editing"));
  for (const setter of ["setEditing:", "setEditing:animated:"])
    method(CONTROLLER, false, setter, (self, args) => {
      stored.set(self, "editing", args(Argument.First) & BOOL_MASK);
    });
  method(CONTROLLER, false, EDIT_TOGGLE, async (self) => {
    const editing = truthy(await send(self, "isEditing"));
    await send(self, "setEditing:animated:", [Number(!editing), YES]);
  });
  method(CONTROLLER, false, "editButtonItem", async (self) => {
    let item = stored.get(self, "editButtonItem");
    if (!item) {
      const created = alloc(classPointer(ctx.names, "UIBarButtonItem"));
      item = Number(
        await send(created, "initWithBarButtonSystemItem:target:action:", [
          SYSTEM_EDIT,
          self,
          ctx.selector(EDIT_TOGGLE),
        ]),
      );
      await stored.hold(self, "editButtonItem", item);
      await ctx.releaseFromHost(item);
    }
    return item;
  });
}
