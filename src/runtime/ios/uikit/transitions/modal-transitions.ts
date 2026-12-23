import { blockServices } from "../../objc/block-services";
import type { ObjcCore } from "../../objc/core";
import type { ServiceHost } from "../../services/host";
import type { ControllerTree, ModalChange, ModalTransitions } from "../navigation/host";
import { floatBits, floatFromBits } from "../../abi/scalars";
import { structureSender } from "../../objc/structure-send";
import type { Rectangle } from "../host";

export const CONTEXT_CLASS = "_UIModalTransitionContext";
const RECT_WORDS = 4;
/** UIModalPresentationCustom, which leaves the presenting view where it is. */
const CUSTOM_STYLE = 4;
/** UIViewAutoresizingFlexibleWidth and FlexibleHeight. */
const FLEXIBLE = 18;

interface Home {
  readonly parent: number;
  readonly index: number;
}
/** One presentation or dismissal under way. */
export interface Transition {
  readonly change: ModalChange;
  readonly container: number;
  readonly from: number;
  readonly to: number;
  readonly bounds: Rectangle;
  readonly style: number;
  readonly animator: number;
  readonly interaction: number;
  readonly completion: number;
  /** Where the presenting controller's view belongs once the transition is over. */
  readonly home: Home | undefined;
  interactive: boolean;
  cancelled: boolean;
}

/** Runs the transitions that apps animate through a transitioning delegate. */
export class Transitions implements ModalTransitions {
  readonly running = new Map<number, Transition>();
  readonly #containers = new Map<number, number>();
  readonly #blocks: ReturnType<typeof blockServices>;
  readonly #structure: ReturnType<typeof structureSender>;
  constructor(
    private readonly host: ServiceHost,
    private readonly core: ObjcCore,
    private readonly tree: ControllerTree,
  ) {
    this.#blocks = blockServices(core);
    this.#structure = structureSender(core);
  }
  async #object(self: number, selector: string, args: number[] = []): Promise<number> {
    return self ? Number(await this.host.send(self, selector, args, true)) : 0;
  }
  /** The outermost controller around `controller`, whose view takes part in the transition. */
  #outermost(controller: number): number {
    const { containers, parents } = this.tree;
    let outer = controller;
    for (
      let next = containers.get(outer) ?? parents.get(outer);
      next;
      next = containers.get(outer) ?? parents.get(outer)
    )
      outer = next;
    return outer;
  }
  async #animator({ presenting, controller, presenter }: ModalChange, delegate: number) {
    return presenting
      ? this.#object(
          delegate,
          "animationControllerForPresentedController:presentingController:sourceController:",
          [controller, this.#outermost(presenter), presenter],
        )
      : this.#object(delegate, "animationControllerForDismissedController:", [controller]);
  }
  /** The view that holds the presentation; it stays in the window until the dismissal. */
  async #container({ controller, view, presenting }: ModalChange, bounds: Rectangle) {
    const known = this.#containers.get(controller);
    if (known) return known;
    const { host } = this,
      window = await this.#object(presenting ? 0 : view, "superview"),
      container = host.alloc(host.classNamed("UIView"));
    await host.send(container, "initWithFrame:", bounds.map(floatBits));
    await host.send(container, "setAutoresizingMask:", [FLEXIBLE]);
    await host.send(window || (await this.#window()), "addSubview:", [container]);
    if (!presenting) await host.send(container, "addSubview:", [view]);
    this.#containers.set(controller, container);
    return container;
  }
  async #window(): Promise<number> {
    const application = await this.#object(
      this.host.classNamed("UIApplication"),
      "sharedApplication",
    );
    return this.#object(application, "keyWindow");
  }
  async #home(view: number): Promise<Home | undefined> {
    const parent = await this.#object(view, "superview");
    if (!parent) return undefined;
    const siblings = this.core.late.input().items(await this.#object(parent, "subviews"));
    return { parent, index: siblings.indexOf(view) };
  }
  async start(change: ModalChange): Promise<boolean> {
    const { host } = this;
    const delegate = await this.#object(change.controller, "transitioningDelegate");
    const animator = await this.#animator(change, delegate);
    if (!animator) return false;
    const interaction = await this.#object(
      delegate,
      change.presenting
        ? "interactionControllerForPresentation:"
        : "interactionControllerForDismissal:",
      [animator],
    );
    const words = await this.#structure(await this.#window(), "bounds", [], RECT_WORDS);
    const [x = 0, y = 0, width = 0, height = 0] = words.map(floatFromBits);
    const bounds: Rectangle = [x, y, width, height];
    const style = await this.#object(change.controller, "modalPresentationStyle");
    const presenter = this.#outermost(change.presenter),
      behind = await this.#object(presenter, "view"),
      home = await this.#home(behind),
      container = await this.#container(change, bounds);
    if (change.presenting && style !== CUSTOM_STYLE)
      await host.send(container, "addSubview:", [behind]);
    const context = host.alloc(host.classNamed(CONTEXT_CLASS));
    this.running.set(context, {
      change,
      container,
      from: change.presenting ? presenter : change.controller,
      to: change.presenting ? change.controller : presenter,
      bounds,
      style,
      animator: host.retain(animator),
      interaction: interaction ? host.retain(interaction) : 0,
      completion: change.completion ? await this.#blocks.copyBlock(change.completion) : 0,
      home,
      interactive: interaction !== 0,
      cancelled: false,
    });
    if (interaction) await host.send(interaction, "startInteractiveTransition:", [context]);
    else await host.send(animator, "animateTransition:", [context]);
    return true;
  }
  /** Puts the presenting view back below the container, then ends the change. */
  async complete(context: number, completed: boolean): Promise<void> {
    const transition = this.running.get(context);
    if (!transition) return;
    this.running.delete(context);
    const { host } = this,
      { change, home, animator, interaction, completion } = transition;
    if (home) {
      const view = await this.#object(this.#outermost(change.presenter), "view");
      if ((await this.#object(view, "superview")) !== home.parent)
        await host.send(home.parent, "insertSubview:atIndex:", [view, home.index]);
    }
    await host.send(animator, "animationEnded:", [Number(completed)], true);
    await change.finish(completed);
    if (completion) {
      if (completed) await this.#blocks.callBlock(completion, []);
      await this.#blocks.releaseBlock(completion);
    }
    await host.release(animator);
    if (interaction) await host.release(interaction);
    await host.release(context);
  }
  async ended(controller: number): Promise<void> {
    const container = this.#containers.get(controller);
    if (!container) return;
    this.#containers.delete(controller);
    await this.host.send(container, "removeFromSuperview");
    await this.host.release(container);
  }
}
