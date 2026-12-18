import { Orientation, Spine, Style } from "./constants";

export interface PageState {
  style: number;
  orientation: number;
  spine: number;
  spacing: number;
  doubleSided: boolean;
  delegate: number;
  dataSource: number;
  container: number;
  scroll: number;
  indicator: number;
  /** The view controllers laid out in the scroll view, in order, each retained. */
  pages: number[];
  /** The view controller registered as the page controller's child. */
  child: number;
  /** What the pages were last laid out for, so layout passes do not repeat it. */
  placed: string;
  /** The index of the visible page. */
  current: number;
  /** The page a drag is heading to, once the delegate was told. */
  pending: number;
  /** A programmatic slide in progress. */
  sliding: { next: number; finish: (appear: boolean) => Promise<void> } | undefined;
  /** Set while the controller moves the offset itself. */
  placing: boolean;
}

export function pageState(style: number, orientation: number, spacing: number): PageState {
  return {
    style,
    orientation,
    spine: style === Style.PageCurl ? Spine.Min : Spine.None,
    spacing,
    doubleSided: false,
    delegate: 0,
    dataSource: 0,
    container: 0,
    scroll: 0,
    indicator: 0,
    pages: [],
    child: 0,
    placed: "",
    current: 0,
    pending: 0,
    sliding: undefined,
    placing: false,
  };
}
export const vertical = (state: PageState): boolean => state.orientation === Orientation.Vertical;
