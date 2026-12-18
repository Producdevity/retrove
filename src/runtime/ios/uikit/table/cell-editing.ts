import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { structureMethod } from "../host";
import type { Cells } from "./cells";
import { flag, TableClass, type TableHost } from "./host";
import { EditingStyle, TableMetric } from "./model";

const INSET_VALUES = 4;
const DEFAULT_SEPARATOR_INSET = [0, TableMetric.SeparatorLeftInset, 0, 0] as const;

/** UITableViewCell editing, indentation and separator properties. */
export function installCellEditing(
  host: TableHost,
  cells: Cells,
  editingStyle: (cell: number) => Promise<number>,
): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(TableClass.Cell, false, selector, implementation);
  method("isEditing", (self) => Number(cells.get(self).editing));
  method("setEditing:", (self, args) => cells.setEditing(self, flag(args(Argument.First))));
  method("setEditing:animated:", (self, args) =>
    cells.setEditing(self, flag(args(Argument.First))),
  );
  for (const selector of ["willTransitionToState:", "didTransitionToState:"])
    method(selector, () => {});
  method("showingDeleteConfirmation", () => 0);
  method("editingStyle", async (self) =>
    cells.get(self).editing ? editingStyle(self) : EditingStyle.None,
  );
  for (const [getter, setter, field] of [
    ["shouldIndentWhileEditing", "setShouldIndentWhileEditing:", "shouldIndentWhileEditing"],
    ["showsReorderControl", "setShowsReorderControl:", "showsReorderControl"],
    ["hidesAccessoryWhenEditing", "setHidesAccessoryWhenEditing:", "hidesAccessoryWhenEditing"],
  ] as const) {
    method(getter, (self) => Number(cells.get(self)[field]));
    method(setter, (self, args) => {
      cells.get(self)[field] = flag(args(Argument.First));
      return cells.refresh(self);
    });
  }
  method("indentationLevel", (self) => cells.get(self).indentationLevel);
  method("setIndentationLevel:", (self, args) => {
    cells.get(self).indentationLevel = args(Argument.First) | 0;
    return cells.refresh(self);
  });
  method("indentationWidth", (self) => floatBits(cells.get(self).indentationWidth));
  method("setIndentationWidth:", (self, args) => {
    cells.get(self).indentationWidth = floatFromBits(args(Argument.First));
    return cells.refresh(self);
  });
  host.structure(
    TableClass.Cell,
    false,
    "separatorInset",
    structureMethod((self, _args, out) => {
      const state = cells.get(self),
        inset = state.separatorInset ?? state.tableSeparatorInset ?? DEFAULT_SEPARATOR_INSET;
      inset.forEach((value, index) => host.write(out + index * WORD_BYTES, floatBits(value)));
    }),
  );
  method("setSeparatorInset:", (self, args) => {
    cells.get(self).separatorInset = Array.from({ length: INSET_VALUES }, (_, index) =>
      floatFromBits(args(index)),
    );
    return cells.refresh(self);
  });
}
