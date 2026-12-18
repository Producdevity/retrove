import { floatBits } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { objectResult } from "../host";
import { classPointer, type UiContext } from "../touch/context";
import {
  CONTROL_CLASS,
  FLEXIBLE_SIZE,
  Frame,
  INDICATOR_HEIGHT,
  Notice,
  SCROLL_CLASS,
  Source,
  Style,
  VIEW_CLASS,
} from "./constants";
import { pageState, vertical, type PageState } from "./state";

const SCROLL_EPSILON = 0.5;
const ENABLED_OFF = 0;

/** The pages of one UIPageViewController: queried from the data source, laid out in a paging scroll view. */
export class PageControllers {
  readonly states = new Map<number, PageState>();
  constructor(private readonly ctx: UiContext) {}
  get(self: number): PageState {
    let state = this.states.get(self);
    if (!state) this.states.set(self, (state = pageState(Style.PageCurl, 0, 0)));
    return state;
  }
  private async make(name: string, args: number[], selector = "initWithFrame:"): Promise<number> {
    const { ctx } = this;
    return objectResult(await ctx.send(ctx.alloc(classPointer(ctx.names, name)), selector, args));
  }
  private async ask(self: number, selector: string, page: number): Promise<number> {
    const source = this.get(self).dataSource;
    if (!source || !this.ctx.helpers.responds(source, selector)) return 0;
    const result = await this.ctx.send(source, selector, [self, page]);
    return typeof result === "number" ? result : 0;
  }
  /** The pages around one, as the data source reports them. */
  async around(self: number, page: number): Promise<number[]> {
    const before = await this.ask(self, Source.Before, page),
      after = await this.ask(self, Source.After, page);
    return [before, page, after].filter(Boolean);
  }
  private size(self: number): readonly [number, number] {
    const [, , width, height] = this.ctx.kit.data(this.get(self).container).bounds;
    return [width, height];
  }
  stride(self: number): number {
    const state = this.get(self),
      [width, height] = this.size(self);
    return (vertical(state) ? height : width) + state.spacing;
  }
  private async seat(view: number, frame: readonly number[]): Promise<void> {
    await this.ctx.send(view, "setFrame:", frame.map(floatBits));
  }
  /** Lays the pages out along the scroll axis and shows the current one. */
  async place(self: number): Promise<void> {
    const { ctx } = this,
      state = this.get(self);
    if (!state.container) return;
    const [width, height] = this.size(self),
      stride = this.stride(self),
      axis = vertical(state),
      signature = [width, height, state.current, ...state.pages].join();
    if (signature === state.placed) return;
    state.placed = signature;
    state.placing = true;
    try {
      await this.seat(state.scroll, [0, 0, axis ? width : stride, axis ? stride : height]);
      const total = stride * state.pages.length;
      await ctx.send(
        state.scroll,
        "setContentSize:",
        [axis ? width : total, axis ? total : height].map(floatBits),
      );
      for (const [index, page] of state.pages.entries()) {
        const view = objectResult(await ctx.send(page, "view"));
        await this.seat(view, [
          axis ? 0 : index * stride,
          axis ? index * stride : 0,
          width,
          height,
        ]);
        if (ctx.kit.data(view).parent !== state.scroll)
          await ctx.send(state.scroll, "addSubview:", [view]);
      }
      const rest = stride * state.current;
      await ctx.send(state.scroll, "setContentOffset:animated:", [
        ...(axis ? [0, rest] : [rest, 0]).map(floatBits),
        ENABLED_OFF,
      ]);
    } finally {
      state.placing = false;
    }
    await this.indicator(self);
  }
  private async adopt(self: number, page: number): Promise<void> {
    const { send } = this.ctx,
      state = this.get(self);
    if (state.child === page) return;
    if (state.child) {
      await send(state.child, "willMoveToParentViewController:", [0]);
      await send(state.child, "removeFromParentViewController");
    }
    state.child = page;
    await send(self, "addChildViewController:", [page]);
    await send(page, "didMoveToParentViewController:", [self]);
  }
  /** Replaces the pages; the current one becomes the child and unused ones leave the scroll view. */
  async arrange(self: number, pages: readonly number[], current: number): Promise<void> {
    const { ctx } = this,
      state = this.get(self),
      old = state.pages;
    state.pages = pages.map((page) => ctx.retain(page));
    state.current = Math.max(0, pages.indexOf(current));
    state.placed = "";
    await this.adopt(self, current);
    for (const page of old) {
      if (!pages.includes(page)) {
        const view = objectResult(await ctx.send(page, "view"));
        if (ctx.kit.data(view).parent === state.scroll) await ctx.send(view, "removeFromSuperview");
      }
      await ctx.releaseFromHost(page);
    }
    await this.place(self);
  }
  async indicator(self: number): Promise<void> {
    const { ctx } = this,
      state = this.get(self),
      source = state.dataSource;
    if (state.style !== Style.Scroll || !state.container || !source) return;
    if (!ctx.helpers.responds(source, Source.Count)) return;
    const count = Number(await ctx.send(source, Source.Count, [self]));
    if (!state.indicator) {
      state.indicator = await this.make(CONTROL_CLASS, [0, 0, 0, 0].map(floatBits));
      await ctx.send(state.indicator, "setUserInteractionEnabled:", [ENABLED_OFF]);
      await ctx.send(state.container, "addSubview:", [state.indicator]);
    }
    const [width, height] = this.size(self),
      index = ctx.helpers.responds(source, Source.Index)
        ? Number(await ctx.send(source, Source.Index, [self]))
        : 0;
    await ctx.send(state.indicator, "setNumberOfPages:", [count]);
    await ctx.send(state.indicator, "setCurrentPage:", [index]);
    await this.seat(state.indicator, [0, height - INDICATOR_HEIGHT, width, INDICATOR_HEIGHT]);
  }
  async load(self: number): Promise<void> {
    const { ctx } = this,
      state = this.get(self),
      screen = [0, 0, ctx.phoneScreen.width, ctx.phoneScreen.height].map(floatBits),
      container = await this.make(VIEW_CLASS, screen),
      scroll = await this.make(SCROLL_CLASS, screen);
    state.container = container;
    state.scroll = scroll;
    await ctx.send(container, "setAutoresizingMask:", [FLEXIBLE_SIZE]);
    await ctx.send(container, "setClipsToBounds:", [1]);
    await ctx.send(scroll, "setPagingEnabled:", [1]);
    await ctx.send(scroll, "setBounces:", [ENABLED_OFF]);
    await ctx.send(scroll, "setShowsHorizontalScrollIndicator:", [ENABLED_OFF]);
    await ctx.send(scroll, "setShowsVerticalScrollIndicator:", [ENABLED_OFF]);
    await ctx.send(scroll, "setDelegate:", [self]);
    await ctx.send(container, "addSubview:", [scroll]);
    await ctx.send(self, "setView:", [container]);
    await ctx.send(scroll, "release");
    await ctx.send(container, "release");
    await this.place(self);
  }
  rest(self: number): number {
    return this.stride(self) * this.get(self).current;
  }
  /** The scroll offset along the paging axis. */
  offset(self: number): number {
    const state = this.get(self),
      bounds = this.ctx.kit.data(state.scroll).bounds;
    return bounds[vertical(state) ? Frame.Y : Frame.X] ?? 0;
  }
  async notify(self: number, selector: string, args: number[]): Promise<void> {
    const delegate = this.get(self).delegate;
    if (delegate && this.ctx.helpers.responds(delegate, selector))
      await this.ctx.send(delegate, selector, [self, ...args]);
  }
  list(pages: readonly number[]): number {
    return this.ctx.collections.array([...pages]);
  }
  async scrolled(self: number): Promise<void> {
    const state = this.get(self);
    if (state.placing || state.sliding || state.pending) return;
    const delta = this.offset(self) - this.rest(self);
    if (Math.abs(delta) < SCROLL_EPSILON) return;
    const target = state.pages[state.current + Math.sign(delta)] ?? 0;
    if (!target) return;
    state.pending = target;
    await this.notify(self, Notice.Will, [this.list([target])]);
  }
  /** Ends a drag: the page under the offset becomes current, and the delegate hears the outcome. */
  async settle(self: number): Promise<void> {
    const state = this.get(self);
    if (state.placing || state.sliding || !state.container) return;
    const index = Math.max(
        0,
        Math.min(state.pages.length - 1, Math.round(this.offset(self) / this.stride(self))),
      ),
      previous = state.pages[state.current] ?? 0,
      next = state.pages[index] ?? previous,
      announced = state.pending;
    state.pending = 0;
    if (next !== previous) {
      await this.appear(self, next, previous, true);
      await this.arrange(self, await this.around(self, next), next);
    } else if (announced) await this.place(self);
    if (announced || next !== previous)
      await this.notify(self, Notice.Did, [1, this.list([previous]), Number(next !== previous)]);
  }
  /** Appearance callbacks for a page change, when the page controller is on screen. */
  async appear(self: number, incoming: number, outgoing: number, animated: boolean): Promise<void> {
    const { send } = this.ctx,
      state = this.get(self);
    if (!state.container || !(await send(state.container, "window"))) return;
    for (const [page, appearing] of [
      [incoming, 1],
      [outgoing, 0],
    ] as const)
      if (page && page !== (appearing ? outgoing : incoming)) {
        await send(page, "beginAppearanceTransition:animated:", [appearing, Number(animated)]);
        await send(page, "endAppearanceTransition");
      }
  }
  refuse(reason: string): never {
    throw new GuestRaise(ExceptionName.InvalidArgument, reason);
  }
}
