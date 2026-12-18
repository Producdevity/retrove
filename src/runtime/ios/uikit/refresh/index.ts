import { floatBits, floatFromBits } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { ControlEvent } from "../control-actions";
import { objectResult } from "../host";
import { Axis, Inset, type ScrollViews } from "../scroll/state";
import { classPointer, type UiContext } from "../touch/context";
import { Frame, HALF, Metrics, Slot } from "./constants";
import { installTableRefresh } from "./table";

const CLASS = "UIRefreshControl";
const SPINNER_CLASS = "UIActivityIndicatorView";
const LABEL_CLASS = "UILabel";
const GRAY_SPINNER = 2;
const CENTERED = 1;
const FLEXIBLE_WIDTH = 2;

class RefreshControls {
  readonly controls = new Set<number>();
  constructor(
    private readonly ctx: UiContext,
    private readonly scrolls: ScrollViews,
  ) {}
  private async make(name: string, selector: string, args: number[]): Promise<number> {
    const { ctx } = this;
    return objectResult(await ctx.send(ctx.alloc(classPointer(ctx.names, name)), selector, args));
  }
  private scroll(self: number): number {
    const parent = this.ctx.kit.data(self).parent;
    return parent && this.scrolls.states.has(parent) ? parent : 0;
  }
  async layout(self: number): Promise<void> {
    const { stored, send, kit } = this.ctx,
      [, , width, height] = kit.data(self).bounds,
      spinner = stored.get(self, Slot.Spinner),
      label = stored.get(self, Slot.Label),
      lift = label ? Metrics.SpinnerLift : 0;
    if (spinner)
      await send(spinner, "setCenter:", [width / HALF, height / HALF - lift].map(floatBits));
    if (label)
      await send(
        label,
        "setFrame:",
        [0, height - Metrics.Title - Metrics.SpinnerLift, width, Metrics.Title].map(floatBits),
      );
  }
  private async settle(self: number, refreshing: boolean): Promise<void> {
    this.ctx.stored.set(self, Slot.Refreshing, Number(refreshing));
    await this.ctx.send(
      this.ctx.stored.get(self, Slot.Spinner),
      refreshing ? "startAnimating" : "stopAnimating",
    );
  }
  async begin(self: number, pulled: boolean): Promise<void> {
    const { stored, send } = this.ctx;
    if (stored.get(self, Slot.Refreshing)) return;
    await this.settle(self, true);
    const scroll = this.scroll(self);
    if (!pulled || !scroll) return;
    this.scrolls.get(scroll).inset[Inset.Top] += Metrics.Height;
    stored.set(self, Slot.Inset, 1);
    await send(self, "sendActionsForControlEvents:", [ControlEvent.ValueChanged]);
  }
  async end(self: number): Promise<void> {
    const { stored } = this.ctx;
    if (!stored.get(self, Slot.Refreshing)) return;
    await this.settle(self, false);
    const scroll = this.scroll(self);
    if (!scroll || !stored.get(self, Slot.Inset)) return;
    this.scrolls.get(scroll).inset[Inset.Top] -= Metrics.Height;
    stored.set(self, Slot.Inset, 0);
    const { scrolls } = this;
    await scrolls.setOffset(scroll, scrolls.clamp(scroll, scrolls.offset(scroll)), true);
  }
  async setup(self: number, frame: readonly number[]): Promise<number> {
    const { ctx } = this;
    ctx.kit.setFrame(self, [
      frame[Frame.X] ?? 0,
      frame[Frame.Y] ?? 0,
      frame[Frame.Width] || ctx.phoneScreen.width,
      frame[Frame.Height] || Metrics.Height,
    ]);
    this.controls.add(self);
    const spinner = await this.make(SPINNER_CLASS, "initWithActivityIndicatorStyle:", [
      GRAY_SPINNER,
    ]);
    ctx.stored.set(self, Slot.Spinner, spinner);
    await ctx.send(self, "addSubview:", [spinner]);
    await ctx.send(spinner, "release");
    await ctx.send(self, "setAutoresizingMask:", [FLEXIBLE_WIDTH]);
    await this.layout(self);
    return self;
  }
  async title(self: number, title: number): Promise<void> {
    const { stored, send } = this.ctx;
    await stored.hold(self, Slot.Title, title);
    let label = stored.get(self, Slot.Label);
    if (title && !label) {
      label = await this.make(LABEL_CLASS, "initWithFrame:", [0, 0, 0, 0]);
      await send(label, "setTextAlignment:", [CENTERED]);
      stored.set(self, Slot.Label, label);
      await send(self, "addSubview:", [label]);
      await send(label, "release");
    }
    if (label) await send(label, "setAttributedText:", [title]);
    await this.layout(self);
  }
  async released(scroll: number, offset: readonly number[]): Promise<void> {
    const control = this.ctx.kit.data(scroll).children.find((child) => this.controls.has(child));
    if (!control || this.ctx.stored.get(control, Slot.Refreshing)) return;
    const base = this.scrolls.get(scroll).inset[Inset.Top];
    if ((offset[Axis.Y] ?? 0) <= -(base + Metrics.Height)) await this.begin(control, true);
  }
}

/** UIRefreshControl and the pull-to-refresh gesture of the scroll view that hosts it. */
export function installRefreshControls(ctx: UiContext, scrolls: ScrollViews): void {
  const refresh = new RefreshControls(ctx, scrolls),
    method = (selector: string, body: HostMethod) => ctx.method(CLASS, false, selector, body);
  ctx.hostClass(CLASS, "UIControl");
  method("init", (self) => refresh.setup(self, []));
  method("initWithFrame:", (self, args) =>
    refresh.setup(
      self,
      [Frame.X, Frame.Y, Frame.Width, Frame.Height].map((index) => floatFromBits(args(index))),
    ),
  );
  method("isRefreshing", (self) => ctx.stored.get(self, Slot.Refreshing));
  method("beginRefreshing", (self) => refresh.begin(self, false));
  method("endRefreshing", (self) => refresh.end(self));
  method("layoutSubviews", (self) => refresh.layout(self));
  method("attributedTitle", (self) => ctx.stored.get(self, Slot.Title));
  method("setAttributedTitle:", (self, args) => refresh.title(self, args(Argument.First)));
  method("dealloc", async (self) => {
    refresh.controls.delete(self);
    await ctx.stored.dispose(self);
    return ctx.deallocateView(self);
  });
  scrolls.onRelease = (scroll, offset) => refresh.released(scroll, offset);
  installTableRefresh(ctx);
}
