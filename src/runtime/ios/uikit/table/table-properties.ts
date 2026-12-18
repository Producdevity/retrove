import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { structureMethod } from "../host";
import { flag, TableClass } from "./host";
import { TableMetric, TableStyle } from "./model";
import type { ColorProperty, HeightProperty, TableState } from "./state";
import type { TableApi } from "./table-api";

const INSET_VALUES = 4;
const DEFAULT_SEPARATOR_INSET = [0, TableMetric.SeparatorLeftInset, 0, 0] as const;
type ViewProperty = "headerView" | "footerView" | "backgroundView";
type FlagProperty =
  | "allowsSelection"
  | "allowsMultipleSelection"
  | "allowsSelectionDuringEditing"
  | "allowsMultipleSelectionDuringEditing";

/** UITableView properties: what the app sets and what the table lays out or draws from it. */
export class TableProperties {
  constructor(private readonly api: TableApi) {}
  private get tables() {
    return this.api.tables;
  }
  private get host() {
    return this.api.host;
  }
  install(): void {
    this.metrics();
    this.selectionModes();
    this.editing();
    this.views();
    this.sectionIndex();
    this.separators();
  }
  /** Replaces a retained object property; false when the value did not change. */
  private async replace(
    self: number,
    field: ViewProperty | ColorProperty,
    value: number,
  ): Promise<boolean> {
    const state = this.tables.get(self),
      old = state[field];
    if (old === value) return false;
    state[field] = value ? this.host.retain(value) : 0;
    if (old) {
      if (this.isView(field) && this.host.parent(old) === self)
        await this.host.send(old, "removeFromSuperview");
      await this.host.release(old);
    }
    return true;
  }
  private isView(field: string): field is ViewProperty {
    return field === "headerView" || field === "footerView" || field === "backgroundView";
  }
  private retained(
    getter: string,
    setter: string,
    field: ViewProperty | ColorProperty,
    after: (self: number) => Promise<void>,
  ): void {
    this.api.method(getter, (self) => this.tables.get(self)[field]);
    this.api.method(setter, async (self, args) => {
      if (await this.replace(self, field, args(Argument.First))) await after(self);
    });
  }
  private float(getter: string, setter: string, field: HeightProperty): void {
    this.api.method(getter, (self) => floatBits(this.tables.get(self)[field]));
    this.api.method(setter, (self, args) => {
      this.tables.get(self)[field] = floatFromBits(args(Argument.First));
    });
  }
  private metrics(): void {
    this.api.method("dataSource", (self) => this.tables.get(self).dataSource);
    this.api.method("setDataSource:", (self, args) => {
      this.tables.get(self).dataSource = args(Argument.First);
    });
    this.api.method("rowHeight", (self) => floatBits(this.tables.get(self).rowHeight));
    this.api.method("setRowHeight:", (self, args) => {
      this.tables.get(self).rowHeight = floatFromBits(args(Argument.First));
    });
    this.float("estimatedRowHeight", "setEstimatedRowHeight:", "estimatedRowHeight");
    this.float(
      "estimatedSectionHeaderHeight",
      "setEstimatedSectionHeaderHeight:",
      "estimatedSectionHeaderHeight",
    );
    this.float(
      "estimatedSectionFooterHeight",
      "setEstimatedSectionFooterHeight:",
      "estimatedSectionFooterHeight",
    );
    for (const [getter, setter, field] of [
      ["sectionHeaderHeight", "setSectionHeaderHeight:", "sectionHeaderHeight"],
      ["sectionFooterHeight", "setSectionFooterHeight:", "sectionFooterHeight"],
    ] as const) {
      this.api.method(getter, (self) => {
        const state: TableState = this.tables.get(self);
        return floatBits(
          state[field] ??
            (state.style === TableStyle.Grouped
              ? TableMetric.GroupedGap
              : TableMetric.PlainTitleHeight),
        );
      });
      this.api.method(setter, async (self, args) => {
        this.tables.get(self)[field] = floatFromBits(args(Argument.First));
        if (this.tables.get(self).loaded) await this.api.changed(self);
      });
    }
    this.api.method("separatorStyle", (self) => this.tables.get(self).separatorStyle);
    this.api.method("setSeparatorStyle:", (self, args) => {
      this.tables.get(self).separatorStyle = args(Argument.First);
      this.host.view(self).needsLayout = true;
    });
  }
  private selectionModes(): void {
    for (const [getter, setter, field] of [
      ["allowsSelection", "setAllowsSelection:", "allowsSelection"],
      ["allowsMultipleSelection", "setAllowsMultipleSelection:", "allowsMultipleSelection"],
      [
        "allowsSelectionDuringEditing",
        "setAllowsSelectionDuringEditing:",
        "allowsSelectionDuringEditing",
      ],
      [
        "allowsMultipleSelectionDuringEditing",
        "setAllowsMultipleSelectionDuringEditing:",
        "allowsMultipleSelectionDuringEditing",
      ],
    ] as const satisfies readonly (readonly [string, string, FlagProperty])[]) {
      this.api.method(getter, (self) => Number(this.tables.get(self)[field]));
      this.api.method(setter, async (self, args) => {
        this.tables.get(self)[field] = flag(args(Argument.First));
        await this.tables.syncCells(self);
      });
    }
  }
  private editing(): void {
    this.api.method("isEditing", (self) => Number(this.tables.get(self).editing));
    for (const selector of ["setEditing:", "setEditing:animated:"])
      this.api.method(selector, async (self, args) => {
        this.tables.get(self).editing = flag(args(Argument.First));
        await this.tables.syncCells(self);
      });
  }
  private views(): void {
    for (const [getter, setter, field] of [
      ["tableHeaderView", "setTableHeaderView:", "headerView"],
      ["tableFooterView", "setTableFooterView:", "footerView"],
    ] as const)
      this.retained(getter, setter, field, async (self) => {
        if (this.tables.get(self).loaded) await this.api.changed(self);
      });
    this.retained("backgroundView", "setBackgroundView:", "backgroundView", async (self) => {
      const view = this.tables.get(self).backgroundView;
      if (view) await this.host.send(self, "insertSubview:atIndex:", [view, 0]);
      this.host.view(self).needsLayout = true;
    });
  }
  private sectionIndex(): void {
    this.api.method(
      "sectionIndexMinimumDisplayRowCount",
      (self) => this.tables.get(self).sectionIndexMinimumDisplayRowCount,
    );
    this.api.method("setSectionIndexMinimumDisplayRowCount:", (self, args) => {
      this.tables.get(self).sectionIndexMinimumDisplayRowCount = args(Argument.First) | 0;
    });
    for (const [getter, setter, field] of [
      ["sectionIndexColor", "setSectionIndexColor:", "sectionIndexColor"],
      [
        "sectionIndexBackgroundColor",
        "setSectionIndexBackgroundColor:",
        "sectionIndexBackgroundColor",
      ],
      [
        "sectionIndexTrackingBackgroundColor",
        "setSectionIndexTrackingBackgroundColor:",
        "sectionIndexTrackingBackgroundColor",
      ],
    ] as const)
      this.retained(getter, setter, field, async () => {});
  }
  private separators(): void {
    this.retained("separatorColor", "setSeparatorColor:", "separatorColor", async (self) => {
      this.host.view(self).needsLayout = true;
    });
    this.host.structure(
      TableClass.Table,
      false,
      "separatorInset",
      structureMethod((self, _args, out) => {
        const inset = this.tables.get(self).separatorInset ?? DEFAULT_SEPARATOR_INSET;
        inset.forEach((value, index) =>
          this.host.write(out + index * WORD_BYTES, floatBits(value)),
        );
      }),
    );
    this.api.method("setSeparatorInset:", (self, args) => {
      this.tables.get(self).separatorInset = Array.from({ length: INSET_VALUES }, (_, index) =>
        floatFromBits(args(index)),
      );
      this.host.view(self).needsLayout = true;
    });
  }
}
