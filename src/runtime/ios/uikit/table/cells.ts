import { floatBits } from "../../abi/scalars";
import type { Rectangle } from "../host";
import { CellStateMask, CellStyle, SelectionStyle, TableMetric } from "./model";
import { createCellState, effectiveAccessory, type CellState, type CellView } from "./cell-state";
import type { TableHost } from "./host";
import { layoutCell } from "./cell-layout";
import { addSubview, classObject } from "./subviews";

const LabelSize = { Default: 20, Subtitle: 18, Detail: 14, Value: 17, ValueTwo: 12 } as const;
const TextAlignment = { Right: 2 } as const;
const Gray = { Detail: 0.5 } as const;
const ValueColor = { red: 0.22, green: 0.33, blue: 0.53 } as const;
const DEFAULT_WIDTH = 320;

/** UITableViewCell state, subviews and layout. */
export class Cells {
  readonly states = new Map<number, CellState>();
  constructor(private readonly host: TableHost) {}
  get(self: number): CellState {
    let state = this.states.get(self);
    if (!state) {
      state = createCellState();
      this.states.set(self, state);
    }
    return state;
  }
  /** Records the reuse identifier of a cell that a nib created without one. */
  identify(self: number, identifier: number): void {
    const state = this.get(self);
    if (state.reuseString) return;
    state.reuseString = this.host.retain(identifier);
    state.reuse = this.host.text(identifier);
  }
  async setup(self: number, style: number, identifier: number, frame?: Rectangle): Promise<number> {
    const state = this.get(self);
    state.style = style;
    if (identifier && !state.reuseString) {
      state.reuseString = this.host.retain(identifier);
      state.reuse = this.host.text(identifier);
    }
    this.host.setFrame(self, frame ?? [0, 0, DEFAULT_WIDTH, TableMetric.RowHeight]);
    if (!state.content) state.content = await addSubview(this.host, self, "UIView");
    return self;
  }
  private async configure(
    label: number,
    size: number,
    bold: boolean,
    color?: number,
  ): Promise<void> {
    const font = await classObject(
      this.host,
      "UIFont",
      bold ? "boldSystemFontOfSize:" : "systemFontOfSize:",
      [floatBits(size)],
    );
    await this.host.send(label, "setFont:", [font]);
    await this.host.send(label, "setBackgroundColor:", [
      await classObject(this.host, "UIColor", "clearColor"),
    ]);
    await this.host.send(label, "setHighlightedTextColor:", [
      await classObject(this.host, "UIColor", "whiteColor"),
    ]);
    if (color) await this.host.send(label, "setTextColor:", [color]);
  }
  private async rgb(channels: readonly number[]): Promise<number> {
    return classObject(
      this.host,
      "UIColor",
      "colorWithRed:green:blue:alpha:",
      [...channels, 1].map(floatBits),
    );
  }
  async textLabel(self: number): Promise<number> {
    const state = this.get(self);
    if (state.textLabel) return state.textLabel;
    if (!state.content) await this.setup(self, state.style, 0, this.host.view(self).frame);
    state.textLabel = await addSubview(this.host, state.content, "UILabel");
    const size =
      state.style === CellStyle.Subtitle
        ? LabelSize.Subtitle
        : state.style === CellStyle.Value2
          ? LabelSize.ValueTwo
          : state.style === CellStyle.Value1
            ? LabelSize.Value
            : LabelSize.Default;
    await this.configure(
      state.textLabel,
      size,
      true,
      state.style === CellStyle.Value2
        ? await this.rgb([ValueColor.red, ValueColor.green, ValueColor.blue])
        : undefined,
    );
    if (state.style === CellStyle.Value2)
      await this.host.send(state.textLabel, "setTextAlignment:", [TextAlignment.Right]);
    this.host.view(self).needsLayout = true;
    return state.textLabel;
  }
  async detailLabel(self: number): Promise<number> {
    const state = this.get(self);
    if (state.detailLabel || state.style === CellStyle.Default) return state.detailLabel;
    await this.textLabel(self);
    state.detailLabel = await addSubview(this.host, state.content, "UILabel");
    if (state.style === CellStyle.Subtitle)
      await this.configure(
        state.detailLabel,
        LabelSize.Detail,
        false,
        await this.rgb([Gray.Detail, Gray.Detail, Gray.Detail]),
      );
    else if (state.style === CellStyle.Value1) {
      await this.configure(
        state.detailLabel,
        LabelSize.Value,
        false,
        await this.rgb([ValueColor.red, ValueColor.green, ValueColor.blue]),
      );
      await this.host.send(state.detailLabel, "setTextAlignment:", [TextAlignment.Right]);
    } else await this.configure(state.detailLabel, LabelSize.Value, true);
    this.host.view(self).needsLayout = true;
    return state.detailLabel;
  }
  async imageView(self: number): Promise<number> {
    const state = this.get(self);
    if (!state.imageView) {
      if (!state.content) await this.setup(self, state.style, 0, this.host.view(self).frame);
      state.imageView = await addSubview(this.host, state.content, "UIImageView");
      this.host.view(self).needsLayout = true;
    }
    return state.imageView;
  }
  async replace(self: number, field: CellView, view: number): Promise<void> {
    const state = this.get(self),
      old = state[field];
    if (old === view) return;
    state[field] = view ? this.host.retain(view) : 0;
    if (old) {
      if (this.host.parent(old) === self) await this.host.send(old, "removeFromSuperview");
      await this.host.release(old);
    }
    if (view) {
      await this.host.send(self, "addSubview:", [view]);
      if (field !== "accessoryView" && field !== "editingAccessoryView")
        await this.host.send(self, "sendSubviewToBack:", [view]);
    }
    await this.refresh(self);
    this.host.view(self).needsLayout = true;
  }
  /** Shows the selection background and accessory that match the cell's current state. */
  async refresh(self: number): Promise<void> {
    const state = this.get(self),
      lit = state.selectionStyle !== SelectionStyle.None && (state.selected || state.highlighted),
      multiple = state.multiple && Boolean(state.multipleSelectionBackgroundView),
      accessory = effectiveAccessory(state);
    for (const [view, shown] of [
      [state.selectedBackgroundView, lit && !multiple],
      [state.multipleSelectionBackgroundView, lit && multiple],
      [state.accessoryView, accessory.view === state.accessoryView],
      [state.editingAccessoryView, accessory.view === state.editingAccessoryView],
    ] as const)
      if (view) await this.host.send(view, "setHidden:", [Number(!shown)]);
    const view = this.host.view(self);
    view.needsDisplay = view.needsLayout = true;
  }
  /** Applies a selected or highlighted change and highlights content that supports it. */
  async mark(self: number, field: "selected" | "highlighted", value: boolean): Promise<void> {
    const state = this.get(self);
    state[field] = value;
    const shown =
      state.selectionStyle !== SelectionStyle.None && (state.selected || state.highlighted);
    await this.refresh(self);
    const walk = async (view: number): Promise<void> => {
      for (const child of this.host.children(view)) {
        if (
          child === state.selectedBackgroundView ||
          child === state.multipleSelectionBackgroundView ||
          child === state.backgroundView
        )
          continue;
        if (
          this.host.responds(child, "setHighlighted:") &&
          !this.host.responds(child, "sendActionsForControlEvents:")
        )
          await this.host.send(child, "setHighlighted:", [Number(shown)]);
        await walk(child);
      }
    };
    if (state.selectionStyle !== SelectionStyle.None) await walk(self);
  }
  /** Enters or leaves editing, telling the cell's subclass about the transition. */
  async setEditing(self: number, editing: boolean): Promise<void> {
    const state = this.get(self);
    if (state.editing === editing) return;
    const mask = editing ? CellStateMask.ShowingEditControl : CellStateMask.Default;
    await this.host.send(self, "willTransitionToState:", [mask], true);
    state.editing = editing;
    await this.refresh(self);
    await this.host.send(self, "didTransitionToState:", [mask], true);
  }
  layout(self: number): void {
    const state = this.states.get(self);
    if (state) layoutCell(this.host, state, this.host.view(self).bounds);
  }
  async destroy(self: number): Promise<void> {
    const state = this.states.get(self);
    this.states.delete(self);
    for (const owned of [
      state?.reuseString,
      state?.accessoryView,
      state?.editingAccessoryView,
      state?.backgroundView,
      state?.selectedBackgroundView,
      state?.multipleSelectionBackgroundView,
    ])
      if (owned) await this.host.release(owned);
    await this.host.deallocateView(self);
  }
}
