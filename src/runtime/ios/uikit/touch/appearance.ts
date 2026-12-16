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
  async attach(
    parent: number,
    child: number,
    change = () => this.ctx.kit.attach(parent, child),
  ): Promise<void> {
    if (child) await this.#change(child, this.inWindow(parent), change);
  }
  async detach(view: number): Promise<void> {
    if (!this.ctx.kit.data(view).parent) return;
    await this.#change(view, false, () => this.ctx.kit.detach(view));
    await this.ctx.releaseFromHost(view);
  }
  makeKey(window: number): Promise<void> {
    return this.#change(window, true, () => this.ctx.kit.key(window));
  }
  forget(controller: number): void {
    this.#visible.delete(controller);
  }
}
