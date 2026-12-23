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
  async present(self: number, controller: number, animated: number, completion = 0): Promise<void> {
    const { host, tree } = this;
    if (!controller || tree.presented.has(self)) return;
    if (tree.presenters.has(controller))
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "Application tried to present modally an active controller.",
      );
    const window = host.keyWindow();
    // UIKit only logs "not in the window hierarchy" here and presents nothing.
    if (!window) return;
    tree.presented.set(self, host.retain(controller));
    tree.presenters.set(controller, self);
    const view = objectResult(await host.send(controller, "view"));
    host.setFrame(view, [...host.view(window).bounds]);
    tree.beingPresented.add(controller);
    const finish = async (completed: boolean): Promise<void> => {
      try {
        if (completed) await this.#appearance(controller, "viewDidAppear:", animated);
        else {
          await this.#appearance(controller, "viewWillDisappear:", animated);
          await this.#leave(self, controller, view, animated);
        }
      } finally {
        tree.beingPresented.delete(controller);
      }
    };
    await this.#appearance(controller, "viewWillAppear:", animated);
    const change = { presenting: true, controller, presenter: self, view, finish, completion };
    if (animated && (await tree.transitions?.start(change))) return;
    await host.send(window, "addSubview:", [view]);
    await finish(true);
    await this.complete(completion);
  }
  /** Takes the controller off the screen and out of the tree. */
  async #leave(
    presenter: number,
    controller: number,
    view: number,
    animated: number,
  ): Promise<void> {
    const { host, tree } = this;
    await host.send(view, "removeFromSuperview");
    tree.presented.delete(presenter);
    tree.presenters.delete(controller);
    await tree.transitions?.ended(controller);
    await this.#appearance(controller, "viewDidDisappear:", animated);
    await host.release(controller);
  }
  async #dismiss(presenter: number, animated: number, completion: number): Promise<void> {
    const { host, tree } = this;
    const controller = tree.presented.get(presenter);
    if (!controller || tree.beingDismissed.has(controller)) return this.complete(completion);
    if (tree.presented.has(controller)) await this.#dismiss(controller, 0, 0);
    const view = objectResult(await host.send(controller, "view"));
    // The app may have dismissed it when it heard that the nested one is gone.
    if (tree.presented.get(presenter) !== controller || tree.beingDismissed.has(controller))
      return this.complete(completion);
    tree.beingDismissed.add(controller);
    const finish = async (completed: boolean): Promise<void> => {
      try {
        if (completed) await this.#leave(presenter, controller, view, animated);
        else
          for (const phase of ["viewWillAppear:", "viewDidAppear:"])
            await this.#appearance(controller, phase, animated);
      } finally {
        tree.beingDismissed.delete(controller);
      }
    };
    await this.#appearance(controller, "viewWillDisappear:", animated);
    const change = { presenting: false, controller, presenter, view, finish, completion };
    if (animated && (await tree.transitions?.start(change))) return;
    await finish(true);
    await this.complete(completion);
  }
  /** A presented controller may dismiss itself; UIKit forwards that to its presenter. */
  async dismissFrom(self: number, animated: number, completion = 0): Promise<void> {
    const { presented, presenters } = this.tree;
    const presenter = presented.has(self) ? self : (presenters.get(self) ?? 0);
    if (presenter) await this.#dismiss(presenter, animated, completion);
    else await this.complete(completion);
  }
  private async complete(block: number): Promise<void> {
    if (block) await this.host.callBlock(block, []);
  }
}

function installPresentation(host: NavigationHost, tree: ControllerTree): void {
  const modal = new ModalPresentation(host, tree);
  host.method(CLASS, false, "presentModalViewController:animated:", async (self, args) => {
    await modal.present(self, args(Argument.First), args(Argument.Second));
  });
  host.method(CLASS, false, "presentViewController:animated:completion:", (self, args) =>
    modal.present(self, args(Argument.First), args(Argument.Second), args(Argument.Third)),
  );
  host.method(CLASS, false, "dismissModalViewControllerAnimated:", (self, args) =>
    modal.dismissFrom(self, args(Argument.First)),
  );
  host.method(CLASS, false, "dismissViewControllerAnimated:completion:", (self, args) =>
    modal.dismissFrom(self, args(Argument.First), args(Argument.Second)),
  );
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
