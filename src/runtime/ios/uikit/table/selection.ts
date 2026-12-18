import { pointerResult } from "./host";
import { rowAt, rowKey } from "./model";
import { comparePaths, hasPath, samePath, type Path, type TableState } from "./state";
import type { TableViews } from "./table-views";

export const SELECTION_CHANGED = "UITableViewSelectionDidChangeNotification";

/** Row selection driven by the data model, guest calls and touches. */
export class TableSelection {
  constructor(private readonly tables: TableViews) {}
  cell(self: number, path: Path | undefined): number {
    return path ? (this.tables.get(self).visible.get(rowKey(...path)) ?? 0) : 0;
  }
  private async mark(self: number, path: Path | undefined, selector: string, value: boolean) {
    const cell = this.cell(self, path);
    if (cell) await this.tables.host.send(cell, selector, [Number(value), 0]);
  }
  /** Replaces the selection with one row, or clears it. */
  async select(self: number, path: Path | undefined): Promise<void> {
    const state = this.tables.get(self);
    const unchanged = path
      ? state.selected.length === 1 && hasPath(state.selected, path)
      : !state.selected.length;
    if (unchanged) return;
    for (const old of state.selected.splice(0))
      await this.mark(self, old, "setSelected:animated:", false);
    if (path) state.selected.push(path);
    await this.mark(self, path, "setSelected:animated:", true);
    await this.changed(self);
  }
  /** Adds a row to the selection. */
  async add(self: number, path: Path): Promise<void> {
    const state = this.tables.get(self);
    if (hasPath(state.selected, path)) return;
    state.selected.push(path);
    state.selected.sort(comparePaths);
    await this.mark(self, path, "setSelected:animated:", true);
    await this.changed(self);
  }
  async deselect(self: number, path: Path | undefined): Promise<void> {
    const state = this.tables.get(self);
    if (!path || !hasPath(state.selected, path)) return;
    state.selected = state.selected.filter((other) => !samePath(other, path));
    await this.mark(self, path, "setSelected:animated:", false);
    await this.changed(self);
  }
  private changed(self: number): Promise<void> {
    return this.tables.host.post(SELECTION_CHANGED, self);
  }
  private row(self: number, touches: number): Path | undefined {
    const point = this.tables.host.touchPoint(touches, self),
      row = point ? rowAt(this.tables.get(self).layout, point[1]) : undefined;
    return row ? [row.section, row.row] : undefined;
  }
  /** Whether a touch may change the selection in the table's current mode. */
  private allowed(state: TableState): boolean {
    return state.editing
      ? state.allowsSelectionDuringEditing || state.allowsMultipleSelectionDuringEditing
      : state.allowsSelection;
  }
  async began(self: number, touches: number): Promise<void> {
    const state = this.tables.get(self);
    if (!this.allowed(state)) return;
    state.pressed = this.row(self, touches);
    await this.mark(self, state.pressed, "setHighlighted:animated:", true);
  }
  async moved(self: number, touches: number): Promise<void> {
    const state = this.tables.get(self);
    if (state.pressed && !samePath(state.pressed, this.row(self, touches)))
      await this.cancelled(self);
  }
  async cancelled(self: number): Promise<void> {
    const state = this.tables.get(self),
      pressed = state.pressed;
    state.pressed = undefined;
    await this.mark(self, pressed, "setHighlighted:animated:", false);
  }
  async ended(self: number, touches: number): Promise<void> {
    const state = this.tables.get(self),
      pressed = state.pressed;
    if (!pressed) return;
    const inside = samePath(pressed, this.row(self, touches));
    await this.cancelled(self);
    if (inside) await this.choose(self, pressed);
  }
  /** What the delegate answers to a will-select or will-deselect message; the path itself when it does not say. */
  private async redirect(self: number, selector: string, path: Path): Promise<Path | undefined> {
    const delegate = this.tables.delegate(self);
    if (!this.tables.host.responds(delegate, selector)) return path;
    const result = pointerResult(await this.tables.ask(delegate, selector, [self], path));
    return result ? this.tables.path(result) : undefined;
  }
  /** Selection by the user: the delegate may redirect or refuse it, and a tap on a selected row of a multiple selection undoes it. */
  private async choose(self: number, path: Path): Promise<void> {
    const delegate = this.tables.delegate(self),
      state = this.tables.get(self),
      multiple = this.tables.multiple(state);
    if (multiple && hasPath(state.selected, path)) {
      const target = await this.redirect(self, "tableView:willDeselectRowAtIndexPath:", path);
      if (!target) return;
      await this.deselect(self, target);
      await this.tables.ask(delegate, "tableView:didDeselectRowAtIndexPath:", [self], target);
      return;
    }
    const target = await this.redirect(self, "tableView:willSelectRowAtIndexPath:", path);
    if (!target) return;
    const previous = multiple ? [] : state.selected.filter((other) => !samePath(other, target));
    if (multiple) await this.add(self, target);
    else await this.select(self, target);
    for (const old of previous)
      await this.tables.ask(delegate, "tableView:didDeselectRowAtIndexPath:", [self], old);
    await this.tables.ask(delegate, "tableView:didSelectRowAtIndexPath:", [self], target);
  }
}
