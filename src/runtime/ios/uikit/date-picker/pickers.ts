import { floatBits } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { ControlEvent } from "../control-actions";
import { objectResult } from "../host";
import { classPointer, type UiContext } from "../touch/context";
import { Mode, applyRow, normalize, rowsFor } from "./model";
import {
  CLASS,
  FLEXIBLE_SIZE,
  Frame,
  configOf,
  layoutOf,
  value,
  type DatePickerState,
} from "./state";

const PICKER = "UIPickerView";
const COMPONENT_WIDTH_FLOOR = 1;

/** Keeps the inner UIPickerView in step with the date picker and reports user changes. */
export class PickerBridge {
  constructor(
    private readonly ctx: UiContext,
    private readonly states: Map<number, DatePickerState>,
  ) {}
  state(self: number): DatePickerState {
    const state = this.states.get(self);
    if (!state) throw new Error("Uninitialized UIDatePicker receiver.");
    return state;
  }
  async create(self: number, frame: readonly number[]): Promise<void> {
    const { ctx } = this,
      state = this.state(self);
    const picker = objectResult(
      await ctx.send(ctx.alloc(classPointer(ctx.names, PICKER)), "initWithFrame:", [
        ...frame.map(floatBits),
      ]),
    );
    state.picker = picker;
    await ctx.send(picker, "setDelegate:", [self]);
    await ctx.send(picker, "setDataSource:", [self]);
    await ctx.send(self, "addSubview:", [picker]);
    await ctx.send(picker, "setAutoresizingMask:", [FLEXIBLE_SIZE]);
    await ctx.send(picker, "release");
    await this.show(self);
  }
  /** Reloads the columns and selects the rows of the current value. */
  async show(self: number): Promise<void> {
    const state = this.state(self),
      { picker } = state;
    if (!picker) return;
    const rows = layoutOf(state);
    await this.ctx.send(picker, "reloadAllComponents");
    for (const [component, row] of rows.entries())
      await this.ctx.send(picker, "selectRow:inComponent:animated:", [row, component, 0]);
  }
  /** Moves to a value, clamped to the limits, and shows it. */
  async assign(self: number, next: number): Promise<void> {
    const state = this.state(self),
      config = configOf(state);
    const clamped = normalize(config, next, state);
    if (config.mode === Mode.CountDown) state.duration = clamped;
    else state.date = clamped;
    await this.show(self);
  }
  install(): void {
    const { ctx } = this,
      method = (selector: string, body: HostMethod) => ctx.method(CLASS, false, selector, body);
    method("numberOfComponentsInPickerView:", (self) => this.state(self).columns.length);
    method(
      "pickerView:numberOfRowsInComponent:",
      (self, args) => this.state(self).columns[args(Argument.Second)]?.rows ?? 0,
    );
    method("pickerView:titleForRow:forComponent:", (self, args) => {
      const column = this.state(self).columns[args(Argument.Third)];
      return ctx.string(column?.title(args(Argument.Second)) ?? "");
    });
    method("pickerView:widthForComponent:", (self, args) => {
      const { columns } = this.state(self),
        total = columns.reduce((sum, column) => sum + column.width, 0),
        width = ctx.kit.data(self).bounds[Frame.Width] ?? 0;
      const weight = columns[args(Argument.Second)]?.width ?? 0;
      return floatBits(Math.max(COMPONENT_WIDTH_FLOOR, (width * weight) / (total || 1)));
    });
    method("pickerView:didSelectRow:inComponent:", async (self, args) => {
      const state = this.state(self),
        column = state.columns[args(Argument.Third)];
      if (!column) return;
      const config = configOf(state),
        before = value(state);
      const next = normalize(
        config,
        applyRow(config, before, column.kind, args(Argument.Second)),
        state,
      );
      if (state.mode === Mode.CountDown) state.duration = next;
      else state.date = next;
      const rows = rowsFor(config, next, state.columns);
      for (const [component, row] of rows.entries())
        await ctx.send(state.picker, "selectRow:inComponent:animated:", [row, component, 0]);
      await ctx.send(self, "sendActionsForControlEvents:", [ControlEvent.ValueChanged]);
    });
  }
}
