import { GeometryField } from "../../abi/scalars";
import type { IndexPaths } from "../../foundation/index-paths";
import type { Rectangle } from "../host";
import type { ScrollViews } from "../scroll/state";
import type { Cells } from "./cells";
import { HeaderFooters } from "./header-footer";
import { integerResult, pointerResult, type TableHost } from "./host";
import { ReusePools } from "./reuse";
import { querySection } from "./sections";
import {
  EditingStyle,
  SectionView,
  SeparatorStyle,
  TableMetric,
  TableStyle,
  layoutTable,
  rowKey,
  rowsBetween,
  sectionViewIndex,
  type RowPosition,
  type SectionInput,
} from "./model";
import { createTableState, hasPath, type Path, type TableState } from "./state";

const SEPARATOR_GRAY = 0.88;
const DEFAULT_SEPARATOR = [SEPARATOR_GRAY, SEPARATOR_GRAY, SEPARATOR_GRAY, 1] as const;

/** UITableView state, data source queries and cell tiling. */
export class TableViews {
  readonly states = new Map<number, TableState>();
  readonly headers: HeaderFooters;
  readonly pools: ReusePools;
  constructor(
    readonly host: TableHost,
    readonly cells: Cells,
    readonly paths: IndexPaths,
    readonly scrolls: ScrollViews,
  ) {
    this.headers = new HeaderFooters(host);
    this.pools = new ReusePools(this);
  }
  get(self: number): TableState {
    let state = this.states.get(self);
    if (!state) {
      state = createTableState();
      this.states.set(self, state);
      this.scrolls.get(self);
    }
    return state;
  }
  delegate(self: number): number {
    return this.scrolls.get(self).delegate;
  }
  /** Sends an optional data source or delegate method with an index path argument. */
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
    const [section, row] = this.paths.indexes(pointer) ?? [];
    return section === undefined || row === undefined ? undefined : [section, row];
  }
  /** Rebuilds the row layout from the data source and returns visible cells to the reuse pool. */
  async reload(self: number): Promise<void> {
    const state = this.get(self);
    state.loaded = true;
    state.selected = [];
    state.pressed = undefined;
    for (const cell of state.visible.values()) await this.pools.enqueue(state, "cell", cell);
    state.visible.clear();
    for (const view of state.sectionViews.splice(0))
      if (view) await this.pools.enqueue(state, "header", view);
    const count = this.host.responds(state.dataSource, "numberOfSectionsInTableView:")
      ? integerResult(
          await this.host.send(state.dataSource, "numberOfSectionsInTableView:", [self]),
        )
      : Number(Boolean(state.dataSource));
    const sections: SectionInput[] = [],
      views: number[] = [];
    state.titles = [];
    for (let section = 0; section < count; section++)
      sections.push(await querySection(this, self, section, views));
    const headerHeight = this.viewHeight(state.headerView),
      layout = layoutTable(sections, headerHeight, this.viewHeight(state.footerView));
    state.layout = layout;
    state.sectionViews = views;
    await this.placeViews(self, state, views);
    const width = this.host.view(self).bounds[GeometryField.Width] ?? 0;
    this.scrolls.get(self).size = [width, layout.height];
    const offset = this.scrolls.offset(self),
      clamped = this.scrolls.clamp(self, offset);
    if (clamped[1] !== offset[1]) await this.scrolls.move(self, clamped);
    this.host.view(self).needsDisplay = true;
  }
  private viewHeight(view: number): number {
    return view ? (this.host.view(view).frame[GeometryField.Height] ?? 0) : 0;
  }
  private async placeViews(self: number, state: TableState, views: readonly number[]) {
    const width = this.host.view(self).bounds[GeometryField.Width] ?? 0,
      place = async (view: number, y: number, height: number) => {
        if (!view) return;
        this.host.setFrame(view, [0, y, width, height]);
        if (this.host.parent(view) !== self) await this.host.send(self, "addSubview:", [view]);
      };
    await place(state.headerView, 0, this.viewHeight(state.headerView));
    for (const [index, section] of state.layout.sections.entries()) {
      await place(
        views[sectionViewIndex(index, SectionView.Header)] ?? 0,
        section.top,
        section.header,
      );
      await place(
        views[sectionViewIndex(index, SectionView.Footer)] ?? 0,
        section.bottom - section.footer,
        section.footer,
      );
    }
    const footer = this.viewHeight(state.footerView);
    await place(state.footerView, state.layout.height - footer, footer);
  }
  /** Takes a pooled or registered cell for the data source; ownership moves to the autorelease pool. */
  dequeue(self: number, identifier: string, required = false): Promise<number> {
    return this.pools.dequeue(self, "cell", identifier, required);
  }
  /** Creates cells for rows that came into view and pools the ones that left. */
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
        await this.tileOnce(self, state);
      } while (state.retile);
    } finally {
      state.tiling = false;
    }
  }
  private async tileOnce(self: number, state: TableState): Promise<void> {
    const bounds = this.host.view(self).bounds,
      [, y, , height] = bounds,
      wanted = rowsBetween(state.layout, y, y + height),
      keys = new Set(wanted.map((row) => rowKey(row.section, row.row)));
    if (
      state.backgroundView &&
      this.host.view(state.backgroundView).frame.some((value, index) => value !== bounds[index])
    )
      this.host.setFrame(state.backgroundView, [...bounds]);
    for (const [key, cell] of [...state.visible]) {
      if (keys.has(key)) continue;
      state.visible.delete(key);
      await this.pools.enqueue(state, "cell", cell);
    }
    for (const row of wanted) {
      const key = rowKey(row.section, row.row);
      let cell = state.visible.get(key);
      if (!cell) {
        cell = await this.create(self, row);
        if (state.retile) {
          await this.pools.enqueue(state, "cell", cell);
          return;
        }
        state.visible.set(key, cell);
      }
      await this.place(self, state, cell, row);
    }
  }
  private async create(self: number, row: RowPosition): Promise<number> {
    const state = this.get(self),
      cell = pointerResult(
        await this.ask(
          state.dataSource,
          "tableView:cellForRowAtIndexPath:",
          [self],
          [row.section, row.row],
        ),
      );
    if (!cell)
      throw new Error(
        `UITableView data source returned no cell for row ${row.row} in section ${row.section}.`,
      );
    this.host.retain(cell);
    for (const [key, shown] of state.visible)
      if (shown === cell) {
        state.visible.delete(key);
        await this.host.release(cell);
      }
    const cellState = this.cells.get(cell);
    cellState.multiple = this.multiple(state);
    if (state.editing !== cellState.editing)
      await this.host.send(cell, "setEditing:animated:", [Number(state.editing), 0]);
    const level = await this.ask(
      this.delegate(self),
      "tableView:indentationLevelForRowAtIndexPath:",
      [self],
      [row.section, row.row],
    );
    if (typeof level === "number") await this.host.send(cell, "setIndentationLevel:", [level]);
    const selected = hasPath(state.selected, [row.section, row.row]);
    if (selected !== cellState.selected)
      await this.host.send(cell, "setSelected:", [Number(selected)]);
    return cell;
  }
  /** Whether a tap adds to the selection instead of replacing it. */
  multiple(state: TableState): boolean {
    return state.editing
      ? state.allowsMultipleSelectionDuringEditing
      : state.allowsMultipleSelection;
  }
  /** Brings the visible cells in line with the table's editing and selection mode. */
  async syncCells(self: number): Promise<void> {
    const state = this.get(self);
    for (const cell of state.visible.values()) {
      this.cells.get(cell).multiple = this.multiple(state);
      if (state.editing !== this.cells.get(cell).editing)
        await this.host.send(cell, "setEditing:animated:", [Number(state.editing), 0]);
      else await this.cells.refresh(cell);
    }
  }
  /** The editing style the delegate gives a cell's row; delete when it does not say. */
  async editingStyle(cell: number): Promise<number> {
    const self = this.host.parent(cell),
      path = this.pathOf(self, cell);
    if (!this.states.has(self) || !path) return EditingStyle.None;
    const style = await this.ask(
      this.delegate(self),
      "tableView:editingStyleForRowAtIndexPath:",
      [self],
      path,
    );
    return typeof style === "number" ? integerResult(style) : EditingStyle.Delete;
  }
  private async place(self: number, state: TableState, cell: number, row: RowPosition) {
    const width = this.host.view(self).bounds[GeometryField.Width] ?? 0,
      grouped = state.style === TableStyle.Grouped,
      inset = grouped ? TableMetric.GroupedInset : 0,
      frame: Rectangle = [inset, row.top, width - inset - inset, row.height],
      current = this.host.view(cell).frame,
      last = row.row + 1 === state.layout.sections[row.section]?.rows.length,
      cellState = this.cells.get(cell),
      separator =
        state.separatorStyle === SeparatorStyle.None || (grouped && last)
          ? undefined
          : ((state.separatorColor ? this.host.rgba(state.separatorColor) : undefined) ??
            DEFAULT_SEPARATOR);
    if (frame.some((value, index) => value !== current[index])) this.host.setFrame(cell, frame);
    const insetChanged = cellState.tableSeparatorInset !== state.separatorInset;
    cellState.tableSeparatorInset = state.separatorInset;
    if (insetChanged || cellState.separator?.join() !== separator?.join()) {
      cellState.separator = separator;
      const view = this.host.view(cell);
      view.needsDisplay = view.needsLayout = true;
    }
    if (this.host.parent(cell) !== self) await this.host.send(self, "addSubview:", [cell]);
  }
  pathOf(self: number, cell: number): Path | undefined {
    for (const [key, shown] of this.get(self).visible) {
      if (shown !== cell) continue;
      const [section = 0, row = 0] = key.split(":").map(Number);
      return [section, row];
    }
    return undefined;
  }
  async destroy(self: number): Promise<void> {
    const state = this.states.get(self);
    this.states.delete(self);
    if (!state) return;
    for (const view of [
      ...state.visible.values(),
      ...[...state.reuse.values()].flat(),
      ...[...state.headerReuse.values()].flat(),
    ])
      await this.host.release(view);
    for (const owned of [
      ...state.sectionViews,
      ...[...state.registry.values()].map((registration) => registration.value),
      state.headerView,
      state.footerView,
      state.backgroundView,
      state.separatorColor,
      state.sectionIndexColor,
      state.sectionIndexBackgroundColor,
      state.sectionIndexTrackingBackgroundColor,
    ])
      if (owned) await this.host.release(owned);
  }
}
