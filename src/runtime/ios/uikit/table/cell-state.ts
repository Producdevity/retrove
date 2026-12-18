import { AccessoryType, CellStyle, SelectionStyle, TableMetric } from "./model";

export interface CellState {
  style: number;
  reuse: string;
  reuseString: number;
  content: number;
  textLabel: number;
  detailLabel: number;
  imageView: number;
  accessory: number;
  accessoryView: number;
  editingAccessory: number;
  editingAccessoryView: number;
  backgroundView: number;
  selectedBackgroundView: number;
  multipleSelectionBackgroundView: number;
  selectionStyle: number;
  target: number;
  accessoryAction: number;
  editAction: number;
  indentationLevel: number;
  indentationWidth: number;
  shouldIndentWhileEditing: boolean;
  showsReorderControl: boolean;
  hidesAccessoryWhenEditing: boolean;
  selected: boolean;
  highlighted: boolean;
  editing: boolean;
  /** The table lets the cell be selected together with other rows. */
  multiple: boolean;
  /** The inset the app set on the cell itself. */
  separatorInset: readonly number[] | undefined;
  /** The inset the app set on the table showing the cell. */
  tableSeparatorInset: readonly number[] | undefined;
  /** Separator line color from the table showing the cell. */
  separator: readonly number[] | undefined;
}
/** The views a cell holds a reference to besides its own subviews. */
export type CellView =
  | "accessoryView"
  | "editingAccessoryView"
  | "backgroundView"
  | "selectedBackgroundView"
  | "multipleSelectionBackgroundView";

export function createCellState(): CellState {
  return {
    style: CellStyle.Default,
    reuse: "",
    reuseString: 0,
    content: 0,
    textLabel: 0,
    detailLabel: 0,
    imageView: 0,
    accessory: AccessoryType.None,
    accessoryView: 0,
    editingAccessory: AccessoryType.None,
    editingAccessoryView: 0,
    backgroundView: 0,
    selectedBackgroundView: 0,
    multipleSelectionBackgroundView: 0,
    selectionStyle: SelectionStyle.Blue,
    target: 0,
    accessoryAction: 0,
    editAction: 0,
    indentationLevel: 0,
    indentationWidth: TableMetric.IndentationWidth,
    shouldIndentWhileEditing: true,
    showsReorderControl: false,
    hidesAccessoryWhenEditing: true,
    selected: false,
    highlighted: false,
    editing: false,
    multiple: false,
    separatorInset: undefined,
    tableSeparatorInset: undefined,
    separator: undefined,
  };
}

/** Which accessory a cell shows: editing swaps in the editing accessory or hides the normal one. */
export function effectiveAccessory(state: CellState): { type: number; view: number } {
  if (state.editing) {
    if (state.editingAccessoryView)
      return { type: AccessoryType.None, view: state.editingAccessoryView };
    if (state.editingAccessory !== AccessoryType.None)
      return { type: state.editingAccessory, view: 0 };
    if (state.hidesAccessoryWhenEditing) return { type: AccessoryType.None, view: 0 };
  }
  return { type: state.accessory, view: state.accessoryView };
}
