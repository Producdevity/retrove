import type { TouchContext } from "./context";

const NOT_ANIMATED = 0;

/**
 * Tells a controller when its view enters or leaves the key window, however the app put it there.
 * Navigation, tab and modal parents send these callbacks to their own children.
 */
export class ViewAppearance {
  readonly #visible = new Set<number>();
  constructor(
    private readonly ctx: Pick<
      TouchContext,
      "state" | "kit" | "services" | "send" | "retain" | "releaseFromHost"
    >,
  ) {}

  inWindow(view: number): boolean {
    const { kit, state } = this.ctx;
    let top = view;
    while (kit.data(top).parent) top = kit.data(top).parent;
    return top !== 0 && top === state.window;
  }
  #controllers(view: number): number[] {
    const { controller, children } = this.ctx.kit.data(view);
    const own = controller && !this.ctx.services.controllerTree.get().parent(controller);
    return [...(own ? [controller] : []), ...children.flatMap((child) => this.#controllers(child))];
  }
  async #change(view: number, visible: boolean, change: () => void): Promise<void> {
    const { retain, releaseFromHost, send } = this.ctx;
    const controllers = this.#controllers(view).filter(
      (controller) => this.#visible.has(controller) !== visible,
    );
    const [before, after] = visible
      ? ["viewWillAppear:", "viewDidAppear:"]
      : ["viewWillDisappear:", "viewDidDisappear:"];
    for (const controller of controllers) {
      retain(controller);
      if (visible) this.#visible.add(controller);
      else this.#visible.delete(controller);
    }
    for (const controller of controllers) await send(controller, before, [NOT_ANIMATED], true);
    change();
    for (const controller of controllers) {
      await send(controller, after, [NOT_ANIMATED], true);
      await releaseFromHost(controller);
    }
  }
  #subtree(view: number): number[] {
    return [view, ...this.ctx.kit.data(view).children.flatMap((child) => this.#subtree(child))];
  }
  /** Keeps views alive while the app hears of their move, which may remove some of them. */
  async #kept(views: readonly number[], work: () => Promise<void>): Promise<void> {
    for (const view of views) this.ctx.retain(view);
    try {
      await work();
    } finally {
      for (const view of views) await this.ctx.releaseFromHost(view);
    }
  }
  /** Gives the views that enter a window what UIAppearance holds for them, and their bar items. */
  async #customize(views: readonly number[]): Promise<void> {
    const { appearances, toolbars } = this.ctx.services;
    for (const view of views) {
      await appearances.get().apply(view);
      for (const item of toolbars.get().elements(view)) await appearances.get().apply(item, view);
    }
  }
  /** UIView's willMove/didMove callbacks around a change of superview or window. */
  async #moving(
    view: number,
    superview: number,
    window: number,
    change: () => Promise<void>,
  ): Promise<void> {
    const { kit, send } = this.ctx;
    const previous = kit.data(view).parent;
    const entering = this.inWindow(view) ? this.ctx.state.window : 0;
    const subtree = entering === window ? [] : this.#subtree(view);
    const optional = (target: number, selector: string, args: number[]) =>
      send(target, selector, args, true);
    await this.#kept(subtree.length ? subtree : [view], async () => {
      if (previous && previous !== superview)
        await optional(previous, "willRemoveSubview:", [view]);
      await optional(view, "willMoveToSuperview:", [superview]);
      for (const moving of subtree) await optional(moving, "willMoveToWindow:", [window]);
      await change();
      if (window) await this.#customize(subtree);
      if (superview) await optional(superview, "didAddSubview:", [view]);
      await optional(view, "didMoveToSuperview", []);
      for (const moved of subtree) await optional(moved, "didMoveToWindow", []);
    });
  }
  async attach(
    parent: number,
    child: number,
    change = () => this.ctx.kit.attach(parent, child),
  ): Promise<void> {
    if (!child) return;
    const window = this.inWindow(parent) ? this.ctx.state.window : 0;
    await this.#moving(child, parent, window, () => this.#change(child, !!window, change));
  }
  async detach(view: number): Promise<void> {
    if (!this.ctx.kit.data(view).parent) return;
    let parent = 0;
    await this.#moving(view, 0, 0, () =>
      this.#change(view, false, () => {
        ({ parent } = this.ctx.kit.data(view));
        this.ctx.kit.detach(view);
      }),
    );
    // The app may have removed the view itself when it heard of the change.
    if (parent) await this.ctx.releaseFromHost(view);
  }
  async makeKey(window: number): Promise<void> {
    const { kit, send, state } = this.ctx;
    const subviews = state.window === window ? [] : this.#subtree(window).slice(1);
    await this.#kept(subviews, async () => {
      for (const view of subviews) await send(view, "willMoveToWindow:", [window], true);
      await this.#change(window, true, () => kit.key(window));
      if (subviews.length) await this.#customize([window, ...subviews]);
      for (const view of subviews) await send(view, "didMoveToWindow", [], true);
    });
  }
  forget(controller: number): void {
    this.#visible.delete(controller);
  }
}
