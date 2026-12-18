import { Argument } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { objectResult } from "../host";
import { NavigationClass, type ControllerTree, type NavigationHost } from "./host";

const CLASS = NavigationClass.Controller;

/** Full-screen modal presentation in the key window, as on iPhone before iOS 5. */
class ModalPresentation {
  constructor(
    private readonly host: NavigationHost,
    private readonly tree: ControllerTree,
  ) {}

  async #appearance(controller: number, phase: string, animated: number): Promise<void> {
    await this.host.send(controller, phase, [animated], true);
  }
  async present(self: number, controller: number, animated: number): Promise<void> {
    const { host, tree } = this;
    if (!controller || tree.presented.has(self)) return;
    if (tree.presenters.has(controller))
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "Application tried to present modally an active controller.",
      );
    const window = host.keyWindow();
    if (!window)
      throw new GuestRaise(
        ExceptionName.InternalInconsistency,
        "Modal view controller presented without a key window.",
      );
    tree.presented.set(self, host.retain(controller));
    tree.presenters.set(controller, self);
    const view = objectResult(await host.send(controller, "view"));
    host.setFrame(view, [...host.view(window).bounds]);
    tree.beingPresented.add(controller);
    try {
      await this.#appearance(controller, "viewWillAppear:", animated);
      await host.send(window, "addSubview:", [view]);
      await this.#appearance(controller, "viewDidAppear:", animated);
    } finally {
      tree.beingPresented.delete(controller);
    }
  }
  async #dismiss(presenter: number, animated: number): Promise<void> {
    const { host, tree } = this;
    const controller = tree.presented.get(presenter);
    if (!controller) return;
    await this.#dismiss(controller, animated);
    const view = objectResult(await host.send(controller, "view"));
    tree.beingDismissed.add(controller);
    try {
      await this.#appearance(controller, "viewWillDisappear:", animated);
      await host.send(view, "removeFromSuperview");
      tree.presented.delete(presenter);
      tree.presenters.delete(controller);
      await this.#appearance(controller, "viewDidDisappear:", animated);
    } finally {
      tree.beingDismissed.delete(controller);
    }
    await host.release(controller);
  }
  /** A presented controller may dismiss itself; UIKit forwards that to its presenter. */
  async dismissFrom(self: number, animated: number): Promise<void> {
    const { presented, presenters } = this.tree;
    const presenter = presented.has(self) ? self : (presenters.get(self) ?? 0);
    if (presenter) await this.#dismiss(presenter, animated);
  }
  async complete(block: number): Promise<void> {
    if (block) await this.host.callBlock(block, []);
  }
}

function installPresentation(host: NavigationHost, tree: ControllerTree): void {
  const modal = new ModalPresentation(host, tree);
  host.method(CLASS, false, "presentModalViewController:animated:", (self, args) =>
    modal.present(self, args(Argument.First), args(Argument.Second)),
  );
  host.method(CLASS, false, "presentViewController:animated:completion:", async (self, args) => {
    const completion = args(Argument.Third);
    await modal.present(self, args(Argument.First), args(Argument.Second));
    await modal.complete(completion);
  });
  host.method(CLASS, false, "dismissModalViewControllerAnimated:", (self, args) =>
    modal.dismissFrom(self, args(Argument.First)),
  );
  host.method(CLASS, false, "dismissViewControllerAnimated:completion:", async (self, args) => {
    const completion = args(Argument.Second);
    await modal.dismissFrom(self, args(Argument.First));
    await modal.complete(completion);
  });
}

function installStyles(host: NavigationHost): void {
  for (const [getter, setter] of [
    ["modalTransitionStyle", "setModalTransitionStyle:"],
    ["modalPresentationStyle", "setModalPresentationStyle:"],
  ] as const) {
    const styles = new Map<number, number>();
    host.method(CLASS, false, getter, (self) => styles.get(self) ?? 0);
    host.method(CLASS, false, setter, (self, args) => {
      styles.set(self, args(Argument.First));
    });
  }
}

export function installModalPresentation(host: NavigationHost, tree: ControllerTree): void {
  installPresentation(host, tree);
  installStyles(host);
  for (const getter of ["modalViewController", "presentedViewController"])
    host.method(CLASS, false, getter, (self) => tree.presented.get(self) ?? 0);
  host.method(CLASS, false, "presentingViewController", (self) => {
    const container = tree.containers.get(self) ?? 0;
    return tree.presenters.get(self) ?? tree.presenters.get(container) ?? 0;
  });
  host.method(CLASS, false, "parentViewController", (self) => tree.parent(self));
  for (const phase of [
    "viewWillAppear:",
    "viewDidAppear:",
    "viewWillDisappear:",
    "viewDidDisappear:",
  ])
    host.method(CLASS, false, phase, () => undefined);
}
