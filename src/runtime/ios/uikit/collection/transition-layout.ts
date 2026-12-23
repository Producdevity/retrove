import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument, type HostMethod } from "../../objc/host";
import { objectResult, structureMethod, type Rectangle } from "../host";
import type { AttributeState } from "./attributes";
import { CollectionClass, ElementCategory, SIZE_WORDS } from "./names";
import { elementKey } from "./state";
import { pointerResult, type CollectionViews } from "./views";

const NAME = CollectionClass.Transition;
const YES = 1;
const CUSTOM = "collectionView:transitionLayoutForOldLayout:newLayout:";
interface Transition {
  readonly current: number;
  readonly next: number;
  progress: number;
  readonly values: Map<string, number>;
}
interface Running {
  readonly layout: number;
  readonly completion: number;
}
export interface TransitionBlocks {
  copy(block: number): Promise<number>;
  release(block: number): Promise<void>;
}
const blend = (from: number, to: number, progress: number) => from + (to - from) * progress;

/** What `state` looks like on its way to `target`. */
export function between(
  state: AttributeState,
  target: AttributeState,
  progress: number,
): Pick<AttributeState, "frame" | "alpha" | "transform" | "zIndex" | "hidden"> {
  const mix = (from: number, to: number | undefined) => blend(from, to ?? from, progress);
  const [x, y, width, height] = state.frame,
    [tx, ty, targetWidth, targetHeight] = target.frame;
  const frame: Rectangle = [
    mix(x, tx),
    mix(y, ty),
    mix(width, targetWidth),
    mix(height, targetHeight),
  ];
  const { zIndex, hidden } = progress < 1 ? state : target;
  return {
    frame,
    alpha: mix(state.alpha, target.alpha),
    transform: state.transform.map((value, index) => mix(value, target.transform[index])),
    zIndex,
    hidden,
  };
}

/** UICollectionViewTransitionLayout and the interactive transitions of a collection view. */
export class TransitionLayouts {
  readonly #transitions = new Map<number, Transition>();
  readonly #running = new Map<number, Running>();
  constructor(
    private readonly views: CollectionViews,
    private readonly blocks: TransitionBlocks,
  ) {}
  #get(self: number): Transition {
    const transition = this.#transitions.get(self);
    if (!transition) throw new Error("The transition layout was not initialized.");
    return transition;
  }
  #method(selector: string, body: HostMethod): void {
    this.views.host.method(NAME, false, selector, body);
  }
  async #at(layout: number, selector: string, args: number[]): Promise<number> {
    return objectResult(await this.views.host.send(layout, selector, args));
  }
  /** Attributes between two layouts' for one element; either stands in for a missing one. */
  async #blended(from: number, to: number, progress: number): Promise<number> {
    const { attributes, host } = this.views;
    if (!from || !to) return from || to;
    const copy = objectResult(await host.send(from, "copy"));
    Object.assign(
      attributes.get(copy),
      between(attributes.get(from), attributes.get(to), progress),
    );
    return host.autorelease(copy);
  }
  async #element(self: number, selector: string, args: number[]): Promise<number> {
    const { current, next, progress } = this.#get(self);
    return this.#blended(
      await this.#at(current, selector, args),
      await this.#at(next, selector, args),
      progress,
    );
  }
  async #inRect(self: number, rect: number[]): Promise<number> {
    const { attributes, host } = this.views,
      { current, next } = this.#get(self),
      seen = new Map<string, number>();
    for (const layout of [current, next]) {
      const list = await this.#at(layout, "layoutAttributesForElementsInRect:", rect);
      for (const pointer of list ? host.items(list) : []) {
        const { category, kind, kindObject, path } = attributes.get(pointer),
          key = elementKey(category, kind, path);
        if (seen.has(key)) continue;
        const at = this.views.created(path);
        const [selector, args] =
          category === ElementCategory.Cell
            ? ["layoutAttributesForItemAtIndexPath:", [at]]
            : category === ElementCategory.Supplementary
              ? ["layoutAttributesForSupplementaryViewOfKind:atIndexPath:", [kindObject, at]]
              : ["layoutAttributesForDecorationViewOfKind:atIndexPath:", [kindObject, at]];
        seen.set(key, (await this.#element(self, selector, args)) || pointer);
      }
    }
    return host.array([...seen.values()]);
  }
  async #start(view: number, next: number, completion: number): Promise<number> {
    const { host } = this.views,
      current = this.views.get(view).layout;
    if (this.#running.has(view))
      throw new GuestRaise(
        ExceptionName.InternalInconsistency,
        "The collection is already in the midst of an interactive transition",
      );
    const custom = pointerResult(
      await this.views.ask(this.views.delegate(view), CUSTOM, [view, current, next]),
    );
    const layout =
      custom ||
      host.autorelease(
        objectResult(
          await host.send(host.alloc(host.classNamed(NAME)), "initWithCurrentLayout:nextLayout:", [
            current,
            next,
          ]),
        ),
      );
    this.#running.set(view, {
      layout,
      completion: completion ? await this.blocks.copy(completion) : 0,
    });
    await this.views.setLayout(view, layout);
    for (const used of [current, next]) {
      this.views.layouts.get(used).view = view;
      await host.send(used, "prepareLayout");
    }
    this.views.invalidate(view);
    return layout;
  }
  async #end(view: number, finished: boolean): Promise<void> {
    const { host } = this.views,
      running = this.#running.get(view);
    if (!running)
      throw new GuestRaise(
        ExceptionName.InternalInconsistency,
        "The collection view is not in an interactive transition",
      );
    this.#running.delete(view);
    const { current, next } = this.#get(running.layout);
    const [chosen, dropped] = finished ? [next, current] : [current, next];
    await this.views.setLayout(view, chosen);
    this.views.layouts.get(dropped).view = 0;
    await this.views.tile(view);
    if (!running.completion) return;
    await host.callBlock(running.completion, [YES, Number(finished)]);
    await this.blocks.release(running.completion);
  }
  install(): void {
    const { host } = this.views,
      view = (selector: string, body: HostMethod) =>
        host.method(CollectionClass.View, false, selector, body);
    host.hostClass(NAME, CollectionClass.Layout);
    this.#installState();
    this.#installLayout();
    view("startInteractiveTransitionToCollectionViewLayout:completion:", (self, args) =>
      this.#start(self, args(Argument.First), args(Argument.Second)),
    );
    view("finishInteractiveTransition", (self) => this.#end(self, true));
    view("cancelInteractiveTransition", (self) => this.#end(self, false));
  }
  #installState(): void {
    const { host } = this.views;
    this.#method("initWithCurrentLayout:nextLayout:", (self, args) => {
      this.#transitions.set(self, {
        current: host.retain(args(Argument.First)),
        next: host.retain(args(Argument.Second)),
        progress: 0,
        values: new Map(),
      });
      return self;
    });
    this.#method("currentLayout", (self) => this.#get(self).current);
    this.#method("nextLayout", (self) => this.#get(self).next);
    this.#method("transitionProgress", (self) => floatBits(this.#get(self).progress));
    this.#method("setTransitionProgress:", async (self, args) => {
      this.#get(self).progress = floatFromBits(args(Argument.First));
      await host.send(self, "invalidateLayout");
    });
    this.#method("updateValue:forAnimatedKey:", (self, args) => {
      this.#get(self).values.set(host.text(args(Argument.Second)), args(Argument.First));
    });
    this.#method(
      "valueForAnimatedKey:",
      (self, args) => this.#get(self).values.get(host.text(args(Argument.First))) ?? 0,
    );
    const inherited = host.implementation(CollectionClass.Layout, "dealloc");
    this.#method("dealloc", async (self) => {
      const transition = this.#transitions.get(self);
      this.#transitions.delete(self);
      if (transition) {
        await host.release(transition.current);
        await host.release(transition.next);
      }
      await inherited(self);
    });
  }
  #installLayout(): void {
    const { host } = this.views;
    this.#method("layoutAttributesForElementsInRect:", (self, args) =>
      this.#inRect(self, [
        args(Argument.First),
        args(Argument.Second),
        args(Argument.Third),
        args(Argument.Fourth),
      ]),
    );
    this.#method("layoutAttributesForItemAtIndexPath:", (self, args) =>
      this.#element(self, "layoutAttributesForItemAtIndexPath:", [args(Argument.First)]),
    );
    for (const selector of [
      "layoutAttributesForSupplementaryViewOfKind:atIndexPath:",
      "layoutAttributesForDecorationViewOfKind:atIndexPath:",
    ])
      this.#method(selector, (self, args) =>
        this.#element(self, selector, [args(Argument.First), args(Argument.Second)]),
      );
    host.structure(
      NAME,
      false,
      "collectionViewContentSize",
      structureMethod(async (self, _args, out) => {
        const { current, next, progress } = this.#get(self);
        const size = async (layout: number) =>
          (await host.sendStructure(layout, "collectionViewContentSize", [], SIZE_WORDS)).map(
            floatFromBits,
          );
        const target = await size(next);
        (await size(current)).forEach((value, index) =>
          host.write(
            out + index * WORD_BYTES,
            floatBits(blend(value, target[index] ?? value, progress)),
          ),
        );
      }),
    );
  }
}
