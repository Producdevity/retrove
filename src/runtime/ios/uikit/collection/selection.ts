import { truthy } from "../gesture/arbitration";
import type { CollectionViews } from "./views";
import { samePath, type Path } from "./state";

/** Selection and highlighting of items, by the data model, guest calls and touches. */
export class CollectionSelection {
  constructor(private readonly views: CollectionViews) {}
  private async mark(self: number, path: Path, selector: string, value: boolean) {
    const cell = this.views.cellAt(self, path);
    if (cell) await this.views.host.send(cell, selector, [Number(value)]);
  }
  private isSelected(self: number, path: Path): boolean {
    return this.views.get(self).selected.some((other) => samePath(other, path));
  }
  async add(self: number, path: Path): Promise<void> {
    if (this.isSelected(self, path)) return;
    this.views.get(self).selected.push(path);
    await this.mark(self, path, "setSelected:", true);
  }
  async remove(self: number, path: Path): Promise<void> {
    const state = this.views.get(self);
    if (!this.isSelected(self, path)) return;
    state.selected = state.selected.filter((other) => !samePath(other, path));
    await this.mark(self, path, "setSelected:", false);
  }
  async clear(self: number): Promise<Path[]> {
    const previous = [...this.views.get(self).selected];
    for (const path of previous) await this.remove(self, path);
    return previous;
  }
  /** Selection by guest code: no delegate calls, and single selection replaces. */
  async select(self: number, path: Path | undefined): Promise<void> {
    if (!path) {
      await this.clear(self);
      return;
    }
    if (!this.views.get(self).allowsMultiple)
      for (const other of this.views.get(self).selected)
        if (!samePath(other, path)) await this.remove(self, other);
    await this.add(self, path);
  }
  private async permitted(self: number, selector: string, path: Path): Promise<boolean> {
    const delegate = this.views.delegate(self),
      value = await this.views.ask(delegate, selector, [self], path);
    return value === undefined || typeof value !== "number" || truthy(value);
  }
  async began(self: number, touches: number): Promise<void> {
    const state = this.views.get(self);
    if (!state.allowsSelection) return;
    const path = this.path(self, touches);
    if (
      !path ||
      !(await this.permitted(self, "collectionView:shouldHighlightItemAtIndexPath:", path))
    )
      return;
    state.pressed = path;
    await this.mark(self, path, "setHighlighted:", true);
    await this.views.ask(
      this.views.delegate(self),
      "collectionView:didHighlightItemAtIndexPath:",
      [self],
      path,
    );
  }
  private path(self: number, touches: number): Path | undefined {
    const point = this.views.host.touchPoint(touches, self);
    return point ? this.views.itemAt(self, point) : undefined;
  }
  async moved(self: number, touches: number): Promise<void> {
    const pressed = this.views.get(self).pressed;
    if (pressed && !samePath(pressed, this.path(self, touches))) await this.cancelled(self);
  }
  async cancelled(self: number): Promise<void> {
    const state = this.views.get(self),
      pressed = state.pressed;
    state.pressed = undefined;
    if (!pressed) return;
    await this.mark(self, pressed, "setHighlighted:", false);
    await this.views.ask(
      this.views.delegate(self),
      "collectionView:didUnhighlightItemAtIndexPath:",
      [self],
      pressed,
    );
  }
  async ended(self: number, touches: number): Promise<void> {
    const pressed = this.views.get(self).pressed;
    if (!pressed) return;
    const inside = samePath(pressed, this.path(self, touches));
    await this.cancelled(self);
    if (inside) await this.choose(self, pressed);
  }
  /** Selection by the user, which the delegate may refuse. */
  private async choose(self: number, path: Path): Promise<void> {
    const delegate = this.views.delegate(self),
      state = this.views.get(self);
    if (state.allowsMultiple && this.isSelected(self, path)) {
      if (!(await this.permitted(self, "collectionView:shouldDeselectItemAtIndexPath:", path)))
        return;
      await this.remove(self, path);
      await this.views.ask(delegate, "collectionView:didDeselectItemAtIndexPath:", [self], path);
      return;
    }
    if (!(await this.permitted(self, "collectionView:shouldSelectItemAtIndexPath:", path))) return;
    const previous = state.allowsMultiple ? [] : [...state.selected];
    for (const other of previous) if (!samePath(other, path)) await this.remove(self, other);
    await this.add(self, path);
    for (const other of previous)
      if (!samePath(other, path))
        await this.views.ask(delegate, "collectionView:didDeselectItemAtIndexPath:", [self], other);
    await this.views.ask(delegate, "collectionView:didSelectItemAtIndexPath:", [self], path);
  }
}
