import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { ControlEvent } from "../control-actions";
import { objectResult, structureMethod } from "../host";
import { classPointer, type UiContext } from "../touch/context";
import {
  Action,
  BAR_STYLE_BLACK,
  CENTERED,
  CLASS,
  CLEAR_WHILE_EDITING,
  Frame,
  Metrics,
  ROUNDED_BORDER,
  SEARCH_RETURN_KEY,
  SEGMENT_NOT_SELECTED,
  Shade,
  Slot,
} from "./constants";

const BOOKMARK_TITLE = "☆";
const RESULTS_TITLE = "≡";
const CANCEL_TITLE = "Cancel";
const SCOPE_CLASS = "UISegmentedControl";
const LABEL_CLASS = "UILabel";
const COLOR_CLASS = "UIColor";
const HALF = 2;

/** Which controls the bar shows and where; the bar recomputes it whenever a property changes. */
export class SearchLayout {
  constructor(private readonly ctx: UiContext) {}
  private flag(self: number, slot: string): boolean {
    return Boolean(this.ctx.stored.get(self, slot));
  }
  private async make(name: string, selector: string, args: number[]): Promise<number> {
    const { ctx } = this;
    return objectResult(await ctx.send(ctx.alloc(classPointer(ctx.names, name)), selector, args));
  }
  private titles(self: number): number[] {
    const array = this.ctx.stored.get(self, Slot.Titles);
    return array ? [...this.ctx.collections.items(array)] : [];
  }
  height(self: number): number {
    const scoped = this.flag(self, Slot.ScopeBar) && this.titles(self).length > 0;
    return (
      Metrics.Row +
      (this.ctx.stored.get(self, Slot.PromptText) ? Metrics.Prompt : 0) +
      (scoped ? Metrics.Scope : 0)
    );
  }
  async configure(self: number): Promise<void> {
    const { stored, send } = this.ctx,
      field = stored.get(self, Slot.Field);
    await send(field, "setBorderStyle:", [ROUNDED_BORDER]);
    await send(field, "setClearButtonMode:", [CLEAR_WHILE_EDITING]);
    await send(field, "setReturnKeyType:", [SEARCH_RETURN_KEY]);
    for (const [slot, title] of [
      [Slot.Cancel, CANCEL_TITLE],
      [Slot.Bookmark, BOOKMARK_TITLE],
      [Slot.Results, RESULTS_TITLE],
    ] as const)
      await send(stored.get(self, slot), "setTitle:forState:", [this.ctx.string(title), 0]);
    await this.sync(self);
  }
  private async scopeControl(self: number): Promise<number> {
    const { stored, send } = this.ctx;
    const old = stored.get(self, Slot.Scope),
      wanted = this.flag(self, Slot.ScopeBar) ? this.titles(self) : [];
    if (old) {
      await send(old, "removeFromSuperview");
      await send(old, "release");
      stored.set(self, Slot.Scope, 0);
    }
    if (!wanted.length) return 0;
    const control = await this.make(SCOPE_CLASS, "initWithItems:", [
      this.ctx.collections.array(wanted),
    ]);
    await send(control, "addTarget:action:forControlEvents:", [
      self,
      this.ctx.selector(Action.Scope),
      ControlEvent.ValueChanged,
    ]);
    await send(control, "setSelectedSegmentIndex:", [
      stored.get(self, Slot.Scoped, SEGMENT_NOT_SELECTED),
    ]);
    await send(self, "addSubview:", [control]);
    stored.set(self, Slot.Scope, control);
    return control;
  }
  /** Rebuilds the scope bar and the prompt label after their properties changed. */
  async rebuild(self: number): Promise<void> {
    const { stored, send } = this.ctx,
      prompt = stored.get(self, Slot.PromptText);
    await this.scopeControl(self);
    let label = stored.get(self, Slot.Prompt);
    if (prompt && !label) {
      label = await this.make(LABEL_CLASS, "initWithFrame:", [0, 0, 0, 0]);
      await send(label, "setTextAlignment:", [CENTERED]);
      stored.set(self, Slot.Prompt, label);
      await send(self, "addSubview:", [label]);
    }
    if (label) await send(label, "setText:", [prompt]);
    await this.sync(self);
  }
  private async color(white: number): Promise<number> {
    const { ctx } = this;
    return objectResult(
      await ctx.send(classPointer(ctx.names, COLOR_CLASS), "colorWithWhite:alpha:", [
        floatBits(white),
        floatBits(Shade.Opaque),
      ]),
    );
  }
  async sync(self: number): Promise<void> {
    const { stored, send, kit } = this.ctx,
      [, , width] = kit.data(self).bounds,
      margin = Metrics.Margin,
      top = stored.get(self, Slot.PromptText) ? Metrics.Prompt : 0,
      tint = stored.get(self, Slot.Tint),
      dark = stored.get(self, Slot.Style) === BAR_STYLE_BLACK;
    await send(self, "setBackgroundColor:", [
      tint || (await this.color(dark ? Shade.Dark : Shade.Light)),
    ]);
    let right = width - margin;
    const place = async (slot: string, shown: boolean, size: number) => {
      const button = stored.get(self, slot);
      await send(button, "setHidden:", [Number(!shown)]);
      if (!shown) return;
      right -= size;
      await send(button, "setFrame:", [right, top, size, Metrics.Row].map(floatBits));
    };
    await place(Slot.Cancel, this.flag(self, Slot.Cancels), Metrics.Cancel);
    await place(Slot.Results, this.flag(self, Slot.ResultsList), Metrics.Icon);
    await place(Slot.Bookmark, this.flag(self, Slot.Bookmarks), Metrics.Icon);
    await send(
      stored.get(self, Slot.Field),
      "setFrame:",
      [margin, top + (Metrics.Row - Metrics.Field) / HALF, right - margin, Metrics.Field].map(
        floatBits,
      ),
    );
    const label = stored.get(self, Slot.Prompt);
    if (label) await send(label, "setFrame:", [0, 0, width, Metrics.Prompt].map(floatBits));
    const scope = stored.get(self, Slot.Scope);
    if (scope)
      await send(
        scope,
        "setFrame:",
        [margin, top + Metrics.Row, width - margin - margin, Metrics.Segment].map(floatBits),
      );
  }
  install(method: (selector: string, body: HostMethod) => void): void {
    const { ctx } = this;
    method("layoutSubviews", (self) => this.sync(self));
    ctx.method(
      CLASS,
      false,
      "sizeThatFits:",
      structureMethod((self, args, out) => {
        const width = floatFromBits(args(Argument.First)) || ctx.kit.data(self).bounds[Frame.Width];
        ctx.write(out, floatBits(width ?? 0));
        ctx.write(out + WORD_BYTES, floatBits(this.height(self)));
      }),
    );
  }
}
