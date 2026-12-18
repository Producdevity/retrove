import { floatBits, floatFromBits, GeometryField } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import type { IndexPaths } from "../../foundation/index-paths";
import { objectResult } from "../host";
import type { ScrollViews } from "../scroll/state";
import type { AttributeState, LayoutAttributes } from "./attributes";
import type { CollectionHost } from "./host";
import type { LayoutStates } from "./layout-state";
import { ElementCategory, SIZE_WORDS } from "./names";
import { Pools } from "./pools";
import type { Reusables } from "./reusable";
import { elementKey, newState, type CollectionState, type Element, type Path } from "./state";

export function integerResult(value: unknown): number {
  return typeof value === "number" ? value | 0 : 0;
}
export function pointerResult(value: unknown): number {
  return typeof value === "number" ? value : 0;
}

/** UICollectionView state, data source queries and element tiling. */
export class CollectionViews {
  readonly states = new Map<number, CollectionState>();
  readonly pools: Pools;
  constructor(
    readonly host: CollectionHost,
    readonly attributes: LayoutAttributes,
    readonly reusables: Reusables,
    readonly layouts: LayoutStates,
    readonly paths: IndexPaths,
    readonly scrolls: ScrollViews,
  ) {
    this.pools = new Pools(this);
  }
  get(self: number): CollectionState {
    let state = this.states.get(self);
    if (!state) {
      state = newState();
      this.states.set(self, state);
      this.scrolls.get(self);
    }
    return state;
  }
  delegate(self: number): number {
    return this.scrolls.get(self).delegate;
  }
  /** Sends an optional data source or delegate method, with an index path appended. */
  async ask(target: number, selector: string, args: number[], path?: Path): Promise<unknown> {
    if (!target || !this.host.responds(target, selector)) return undefined;
    if (!path) return this.host.send(target, selector, args);
    const pointer = this.paths.create(path);
    try {
      return await this.host.send(target, selector, [...args, pointer]);
    } finally {
      await this.host.release(pointer);
    }
  }
  path(pointer: number): Path | undefined {
    const [section, item] = this.paths.indexes(pointer) ?? [];
    return section === undefined || item === undefined ? undefined : [section, item];
  }
  /** An autoreleased NSIndexPath. */
  created(path: Path): number {
    return this.host.autorelease(this.paths.create(path));
  }
  async setLayout(self: number, layout: number): Promise<void> {
    const state = this.get(self),
      old = state.layout;
    if (old === layout) return;
    state.layout = layout ? this.host.retain(layout) : 0;
    if (layout) this.layouts.get(layout).view = self;
    if (old) {
      this.layouts.get(old).view = 0;
      await this.host.release(old);
    }
    if (state.loaded) await this.reload(self);
    else this.invalidate(self);
  }
  invalidate(self: number): void {
    this.get(self).prepared = false;
    this.host.view(self).needsLayout = true;
  }
  /** Asks the data source for the counts, then lays out and shows the elements again. */
  async reload(self: number): Promise<void> {
    const state = this.get(self);
    state.loaded = true;
    state.selected = [];
    state.pressed = undefined;
    await this.refresh(self);
  }
  /** Reloads the content but keeps the selection. */
  async refresh(self: number): Promise<void> {
    const state = this.get(self);
    state.loaded = true;
    for (const element of [...state.elements.values()]) await this.pools.enqueue(self, element);
    state.elements.clear();
    state.counts = await this.counts(self, state);
    await this.prepare(self);
    state.selected = state.selected.filter(
      ([section, item]) => item < (state.counts[section] ?? 0),
    );
  }
  private async counts(self: number, state: CollectionState): Promise<number[]> {
    const source = state.dataSource,
      sections = this.host.responds(source, "numberOfSectionsInCollectionView:")
        ? integerResult(await this.host.send(source, "numberOfSectionsInCollectionView:", [self]))
        : Number(Boolean(source)),
      counts: number[] = [];
    for (let section = 0; section < sections; section++)
      counts.push(
        Math.max(
          0,
          integerResult(
            await this.host.send(source, "collectionView:numberOfItemsInSection:", [self, section]),
          ),
        ),
      );
    return counts;
  }
  /** Lets the layout compute its attributes and sets the scrollable size from it. */
  async prepare(self: number): Promise<void> {
    const state = this.get(self);
    state.prepared = true;
    state.generation++;
    state.bounds = [...this.host.view(self).bounds];
    if (!state.layout) {
      this.scrolls.get(self).size = [0, 0];
      return;
    }
    await this.host.send(state.layout, "prepareLayout");
    const [width = 0, height = 0] = (
      await this.host.sendStructure(state.layout, "collectionViewContentSize", [], SIZE_WORDS)
    ).map(floatFromBits);
    this.scrolls.get(self).size = [width, height];
    const offset = this.scrolls.offset(self),
      clamped = this.scrolls.clamp(self, offset);
    if (clamped[0] !== offset[0] || clamped[1] !== offset[1])
      await this.scrolls.move(self, clamped);
    this.host.view(self).needsDisplay = true;
  }
  /** Creates views for elements that came into view and pools the ones that left. */
  async tile(self: number): Promise<void> {
    const state = this.get(self);
    if (state.tiling) {
      state.retile = true;
      return;
    }
    state.tiling = true;
    try {
      do {
        state.retile = false;
        if (!state.loaded) await this.reload(self);
        else await this.revalidate(self, state);
        await this.tileOnce(self, state);
      } while (state.retile);
    } finally {
      state.tiling = false;
    }
  }
  private async revalidate(self: number, state: CollectionState): Promise<void> {
    const bounds = this.host.view(self).bounds;
    if (state.prepared && bounds.every((value, index) => value === state.bounds[index])) return;
    if (state.prepared && state.layout) {
      const changed = await this.host.send(
        state.layout,
        "shouldInvalidateLayoutForBoundsChange:",
        bounds.map(floatBits),
      );
      if (changed) state.prepared = false;
      else state.bounds = [...bounds];
    }
    if (!state.prepared) await this.prepare(self);
  }
  private async wanted(self: number, state: CollectionState): Promise<number[]> {
    if (!state.layout) return [];
    const [x, y, width, height] = this.host.view(self).bounds,
      list = objectResult(
        await this.host.send(
          state.layout,
          "layoutAttributesForElementsInRect:",
          [x, y, width, height].map(floatBits),
        ),
      );
    return list ? [...this.host.items(list)] : [];
  }
  private async tileOnce(self: number, state: CollectionState): Promise<void> {
    const wanted = (await this.wanted(self, state)).map((pointer) => this.host.retain(pointer)),
      keys = new Set<string>();
    try {
      const found = wanted.map((pointer) => {
        const attributes = this.attributes.get(pointer);
        const key = elementKey(attributes.category, attributes.kind, attributes.path);
        keys.add(key);
        return { pointer, attributes, key };
      });
      for (const [key, element] of [...state.elements]) {
        if (keys.has(key)) continue;
        state.elements.delete(key);
        await this.pools.enqueue(self, element);
      }
      for (const { pointer, attributes, key } of found) {
        let element = state.elements.get(key);
        if (!element) {
          element = await this.pools.create(self, attributes);
          if (state.retile) {
            await this.pools.enqueue(self, element);
            return;
          }
          state.elements.set(key, element);
        }
        await this.place(self, state, element, pointer);
      }
      await this.stack(self, state, found);
    } finally {
      for (const pointer of wanted) await this.host.release(pointer);
    }
  }
  private async place(self: number, state: CollectionState, element: Element, attributes: number) {
    if (element.generation !== state.generation) {
      await this.host.send(element.view, "applyLayoutAttributes:", [attributes]);
      element.generation = state.generation;
    }
    if (this.host.parent(element.view) !== self)
      await this.host.send(self, "addSubview:", [element.view]);
  }
  /** Orders the visible elements by zIndex when any of them has one. */
  private async stack(
    self: number,
    state: CollectionState,
    found: readonly { attributes: AttributeState; key: string }[],
  ) {
    if (found.every(({ attributes }) => attributes.zIndex === 0)) return;
    const ordered = [...found].sort(
      (left, right) => left.attributes.zIndex - right.attributes.zIndex,
    );
    for (const { key } of ordered) {
      const view = state.elements.get(key)?.view;
      if (view && this.host.parent(view) === self)
        await this.host.send(self, "bringSubviewToFront:", [view]);
    }
  }
  /** The visible elements of one category. */
  visible(self: number, category: number): readonly Element[] {
    return [...this.get(self).elements.values()].filter((element) => element.category === category);
  }
  cellAt(self: number, path: Path): number {
    return this.get(self).elements.get(elementKey(ElementCategory.Cell, "", path))?.view ?? 0;
  }
  /** The item whose cell contains the point, in the collection view's coordinates. */
  itemAt(self: number, point: readonly [number, number]): Path | undefined {
    const found = this.visible(self, ElementCategory.Cell).filter((element) => {
      const [x, y, width, height] = this.host.view(element.view).frame;
      return point[0] >= x && point[0] < x + width && point[1] >= y && point[1] < y + height;
    });
    return found[found.length - 1]?.path;
  }
  async destroy(self: number): Promise<void> {
    const state = this.states.get(self);
    this.states.delete(self);
    if (!state) return;
    for (const view of [
      ...[...state.elements.values()].map((element) => element.view),
      ...[...state.reuse.values()].flat(),
    ])
      await this.host.release(view);
    for (const registration of state.registry.values()) await this.host.release(registration.value);
    if (state.background) await this.host.release(state.background);
    if (state.layout) {
      this.layouts.get(state.layout).view = 0;
      await this.host.release(state.layout);
    }
  }
  /** Sizes in the collection view's own coordinates. */
  size(self: number): readonly [number, number] {
    const bounds = this.host.view(self).bounds;
    return [bounds[GeometryField.Width] ?? 0, bounds[GeometryField.Height] ?? 0];
  }
  fail(reason: string): never {
    throw new GuestRaise(ExceptionName.InternalInconsistency, reason);
  }
}
