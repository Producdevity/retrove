import { SeparatorStyle, TableMetric, TableStyle, type TableLayout } from "./model";

export type Path = readonly [section: number, row: number];
export interface SectionTitles {
  readonly header: string | undefined;
  readonly footer: string | undefined;
}
/** A class or nib registered for a reuse identifier. */
export interface Registration {
  readonly nib: boolean;
  readonly value: number;
}
/** Properties that hold a retained UIColor. */
export type ColorProperty =
  | "separatorColor"
  | "sectionIndexColor"
  | "sectionIndexBackgroundColor"
  | "sectionIndexTrackingBackgroundColor";
/** CGFloat properties that only remember what the app set. */
export type HeightProperty =
  | "estimatedRowHeight"
  | "estimatedSectionHeaderHeight"
  | "estimatedSectionFooterHeight";

export interface TableState {
  style: number;
  dataSource: number;
  rowHeight: number;
  separatorStyle: number;
  allowsSelection: boolean;
  allowsMultipleSelection: boolean;
  allowsSelectionDuringEditing: boolean;
  allowsMultipleSelectionDuringEditing: boolean;
  editing: boolean;
  headerView: number;
  footerView: number;
  backgroundView: number;
  separatorColor: number;
  sectionIndexColor: number;
  sectionIndexBackgroundColor: number;
  sectionIndexTrackingBackgroundColor: number;
  sectionIndexMinimumDisplayRowCount: number;
  estimatedRowHeight: number;
  estimatedSectionHeaderHeight: number;
  estimatedSectionFooterHeight: number;
  /** Set by the app; the style's default applies until then. */
  sectionHeaderHeight: number | undefined;
  sectionFooterHeight: number | undefined;
  /** Left, right inset of the separator line once the app has set one. */
  separatorInset: readonly number[] | undefined;
  layout: TableLayout;
  titles: SectionTitles[];
  sectionViews: number[];
  visible: Map<string, number>;
  reuse: Map<string, number[]>;
  headerReuse: Map<string, number[]>;
  registry: Map<string, Registration>;
  /** Selected rows in ascending order. */
  selected: Path[];
  pressed: Path | undefined;
  loaded: boolean;
  tiling: boolean;
  retile: boolean;
  updates: number;
}

export function createTableState(): TableState {
  return {
    style: TableStyle.Plain,
    dataSource: 0,
    rowHeight: TableMetric.RowHeight,
    separatorStyle: SeparatorStyle.SingleLine,
    allowsSelection: true,
    allowsMultipleSelection: false,
    allowsSelectionDuringEditing: false,
    allowsMultipleSelectionDuringEditing: false,
    editing: false,
    headerView: 0,
    footerView: 0,
    backgroundView: 0,
    separatorColor: 0,
    sectionIndexColor: 0,
    sectionIndexBackgroundColor: 0,
    sectionIndexTrackingBackgroundColor: 0,
    sectionIndexMinimumDisplayRowCount: 0,
    estimatedRowHeight: 0,
    estimatedSectionHeaderHeight: 0,
    estimatedSectionFooterHeight: 0,
    sectionHeaderHeight: undefined,
    sectionFooterHeight: undefined,
    separatorInset: undefined,
    layout: { sections: [], height: 0 },
    titles: [],
    sectionViews: [],
    visible: new Map(),
    reuse: new Map(),
    headerReuse: new Map(),
    registry: new Map(),
    selected: [],
    pressed: undefined,
    loaded: false,
    tiling: false,
    retile: false,
    updates: 0,
  };
}

export function samePath(left: Path | undefined, right: Path | undefined): boolean {
  return left?.[0] === right?.[0] && left?.[1] === right?.[1];
}
export function hasPath(paths: readonly Path[], path: Path | undefined): boolean {
  return paths.some((other) => samePath(other, path));
}
export function comparePaths(left: Path, right: Path): number {
  return left[0] - right[0] || left[1] - right[1];
}
