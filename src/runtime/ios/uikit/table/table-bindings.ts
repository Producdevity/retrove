import { floatBits, floatFromBits, GeometryField, WORD_BYTES } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { structureMethod } from "../host";
import { flag, TableClass } from "./host";
import {
  SectionView,
  TableMetric,
  TableStyle,
  rowAt,
  rowKey,
  rowPosition,
  rowsBetween,
  scrollOffset,
  type TableLayout,
} from "./model";
import type { TableSelection } from "./selection";
import type { Path } from "./state";
import { TableApi } from "./table-api";
import { installTablePools } from "./table-pool-bindings";
import { TableProperties } from "./table-properties";
import type { TableViews } from "./table-views";

const STYLE_ARGUMENT = 4;

function readRect(args: (index: number) => number): [number, number, number, number] {
  return [
    floatFromBits(args(GeometryField.X)),
    floatFromBits(args(GeometryField.Y)),
    floatFromBits(args(GeometryField.Width)),
    floatFromBits(args(GeometryField.Height)),
  ];
}

export class TableBindings {
  private readonly api: TableApi;
  private readonly properties: TableProperties;
  constructor(
    private readonly tables: TableViews,
    private readonly selection: TableSelection,
  ) {
    this.api = new TableApi(tables, selection);
    this.properties = new TableProperties(this.api);
  }
  private get host() {
    return this.tables.host;
  }
  private method(selector: string, implementation: HostMethod): void {
    this.api.method(selector, implementation);
  }
  private changed(self: number): Promise<void> {
    return this.api.changed(self);
  }
  private created(path: Path): number {
    return this.api.created(path);
  }
  install(): void {
    this.initializers();
    this.properties.install();
    installTablePools(this.api);
    this.data();
    this.queries();
    this.touches();
  }
  private initializers(): void {
    const setup = (self: number, style: number, frame?: [number, number, number, number]) => {
      this.tables.get(self).style = style;
      return frame ? this.host.setFrame(self, frame) : self;
    };
    this.method("init", (self) => setup(self, TableStyle.Plain));
    this.method("initWithFrame:", (self, args) => setup(self, TableStyle.Plain, readRect(args)));
    this.method("initWithFrame:style:", (self, args) =>
      setup(self, args(STYLE_ARGUMENT), readRect(args)),
    );
    this.method("style", (self) => this.tables.get(self).style);
    this.method("layoutSubviews", (self) => this.tables.tile(self));
    this.method("dealloc", async (self) => {
      await this.tables.destroy(self);
      this.tables.scrolls.states.delete(self);
      await this.host.deallocateView(self);
    });
  }
  private data(): void {
    this.method("reloadData", (self) => this.changed(self));
    this.method("beginUpdates", (self) => {
      this.tables.get(self).updates++;
    });
    this.method("endUpdates", async (self) => {
      const state = this.tables.get(self);
      state.updates = Math.max(0, state.updates - 1);
      await this.changed(self);
    });
    for (const selector of [
      "reloadSections:withRowAnimation:",
      "insertSections:withRowAnimation:",
      "deleteSections:withRowAnimation:",
      "reloadRowsAtIndexPaths:withRowAnimation:",
      "insertRowsAtIndexPaths:withRowAnimation:",
      "deleteRowsAtIndexPaths:withRowAnimation:",
      "reloadSectionIndexTitles",
    ])
      this.method(selector, (self) => this.changed(self));
    for (const selector of ["moveRowAtIndexPath:toIndexPath:", "moveSection:toSection:"])
      this.method(selector, (self) => this.changed(self));
    this.selections();
    this.method("scrollToRowAtIndexPath:atScrollPosition:animated:", (self, args) => {
      const path = this.tables.path(args(Argument.First));
      return path
        ? this.scrollTo(self, path, args(Argument.Second), Boolean(args(Argument.Third)))
        : undefined;
    });
  }
  private selections(): void {
    this.method("selectRowAtIndexPath:animated:scrollPosition:", async (self, args) => {
      const path = this.tables.path(args(Argument.First)),
        state = this.tables.get(self);
      if (path && this.tables.multiple(state)) await this.selection.add(self, path);
      else await this.selection.select(self, path);
      if (path) await this.scrollTo(self, path, args(Argument.Third), flag(args(Argument.Second)));
    });
    this.method("deselectRowAtIndexPath:animated:", (self, args) =>
      this.selection.deselect(self, this.tables.path(args(Argument.First))),
    );
    this.method("indexPathForSelectedRow", (self) => {
      const [first] = this.tables.get(self).selected;
      return first ? this.created(first) : 0;
    });
    this.method("indexPathsForSelectedRows", (self) => {
      const selected = this.tables.get(self).selected;
      return selected.length ? this.host.array(selected.map((path) => this.created(path))) : 0;
    });
    this.method("scrollToNearestSelectedRowAtScrollPosition:animated:", async (self, args) => {
      const [, y, , height] = this.host.view(self).bounds,
        layout = this.tables.get(self).layout,
        middle = y + height * TableMetric.Half,
        distance = (path: Path) => {
          const row = rowPosition(layout, ...path);
          return row ? Math.abs(row.top + row.height * TableMetric.Half - middle) : Infinity;
        },
        nearest = this.tables
          .get(self)
          .selected.toSorted((left, right) => distance(left) - distance(right))[0];
      if (nearest)
        await this.scrollTo(self, nearest, args(Argument.First), flag(args(Argument.Second)));
    });
  }
  private async scrollTo(self: number, path: Path, position: number, animated: boolean) {
    if (!this.tables.get(self).loaded) await this.tables.reload(self);
    const row = rowPosition(this.tables.get(self).layout, ...path);
    if (!row) return;
    const [x, y, , height] = this.host.view(self).bounds,
      target = this.tables.scrolls.clamp(self, [x, scrollOffset(row, position, y, height)]);
    await this.tables.scrolls.setOffset(self, target, animated);
  }
  private queries(): void {
    this.method("numberOfSections", (self) => this.tables.get(self).layout.sections.length);
    this.method(
      "numberOfRowsInSection:",
      (self, args) => this.tables.get(self).layout.sections[args(Argument.First)]?.rows.length ?? 0,
    );
    this.method("cellForRowAtIndexPath:", (self, args) =>
      this.selection.cell(self, this.tables.path(args(Argument.First))),
    );
    this.method("indexPathForCell:", (self, args) => {
      const path = this.tables.pathOf(self, args(Argument.First));
      return path ? this.created(path) : 0;
    });
    this.method("indexPathForRowAtPoint:", (self, args) => {
      const row = rowAt(this.tables.get(self).layout, floatFromBits(args(Argument.Second)));
      return row ? this.created([row.section, row.row]) : 0;
    });
    const visibleRows = (self: number) => {
      const [, y, , height] = this.host.view(self).bounds;
      return rowsBetween(this.tables.get(self).layout, y, y + height);
    };
    this.method("visibleCells", (self) => {
      const state = this.tables.get(self);
      return this.host.array(
        visibleRows(self).flatMap((row) => state.visible.get(rowKey(row.section, row.row)) ?? []),
      );
    });
    this.method("indexPathsForVisibleRows", (self) =>
      this.host.array(visibleRows(self).map((row) => this.created([row.section, row.row]))),
    );
    this.method("indexPathsForRowsInRect:", (self, args) => {
      const [, y, , height] = readRect(args);
      return this.host.array(
        rowsBetween(this.tables.get(self).layout, y, y + height).map((row) =>
          this.created([row.section, row.row]),
        ),
      );
    });
    this.rectangle("rectForRowAtIndexPath:", (layout, index) => {
      const path = this.tables.path(index);
      return path ? rowPosition(layout, ...path) : undefined;
    });
    this.rectangle("rectForSection:", (layout, index) => {
      const section = layout.sections[index];
      return section && { top: section.top, height: section.bottom - section.top };
    });
    for (const [selector, kind] of [
      ["rectForHeaderInSection:", SectionView.Header],
      ["rectForFooterInSection:", SectionView.Footer],
    ] as const)
      this.rectangle(selector, (layout, index) => {
        const section = layout.sections[index];
        if (!section) return undefined;
        return kind === SectionView.Header
          ? { top: section.top, height: section.header }
          : { top: section.bottom - section.footer, height: section.footer };
      });
  }
  /** A full-width rectangle in content coordinates, empty when the part does not exist. */
  private rectangle(
    selector: string,
    find: (layout: TableLayout, index: number) => { top: number; height: number } | undefined,
  ): void {
    this.host.structure(
      TableClass.Table,
      false,
      selector,
      structureMethod((self, args, out) => {
        const part = find(this.tables.get(self).layout, args(Argument.First)),
          width = this.host.view(self).bounds[GeometryField.Width] ?? 0,
          rect = part ? [0, part.top, width, part.height] : [0, 0, 0, 0];
        rect.forEach((value, index) => this.host.write(out + index * WORD_BYTES, floatBits(value)));
      }),
    );
  }
  private touches(): void {
    this.method("touchesBegan:withEvent:", (self, args) =>
      this.selection.began(self, args(Argument.First)),
    );
    this.method("touchesMoved:withEvent:", (self, args) =>
      this.selection.moved(self, args(Argument.First)),
    );
    this.method("touchesEnded:withEvent:", (self, args) =>
      this.selection.ended(self, args(Argument.First)),
    );
    this.method("touchesCancelled:withEvent:", (self) => this.selection.cancelled(self));
  }
}
