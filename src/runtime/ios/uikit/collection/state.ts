import type { Path } from "./attributes";
import type { UpdateItem } from "./update-items";

export type { Path } from "./attributes";
export interface Registration {
  /** A UINib when true, otherwise a class. */
  nib: boolean;
  /** Retained by the collection view or layout. */
  value: number;
}
export interface Element {
  view: number;
  category: number;
  kind: string;
  path: Path;
  /** Layout generation the view last received attributes from. */
  generation: number;
}
export interface CollectionState {
  dataSource: number;
  layout: number;
  background: number;
  counts: number[];
  elements: Map<string, Element>;
  reuse: Map<string, number[]>;
  registry: Map<string, Registration>;
  selected: Path[];
  pressed: Path | undefined;
  allowsSelection: boolean;
  allowsMultiple: boolean;
  loaded: boolean;
  /** The layout has prepared its attributes for the current counts and bounds. */
  prepared: boolean;
  tiling: boolean;
  retile: boolean;
  updates: number;
  /** What changed since the layout was last told. */
  changes: UpdateItem[];
  generation: number;
  /** Bounds the layout last saw. */
  bounds: readonly [number, number, number, number];
}
export function newState(): CollectionState {
  return {
    dataSource: 0,
    layout: 0,
    background: 0,
    counts: [],
    elements: new Map(),
    reuse: new Map(),
    registry: new Map(),
    selected: [],
    pressed: undefined,
    allowsSelection: true,
    allowsMultiple: false,
    loaded: false,
    prepared: false,
    tiling: false,
    retile: false,
    updates: 0,
    changes: [],
    generation: 0,
    bounds: [0, 0, 0, 0],
  };
}
export function elementKey(category: number, kind: string, [section, item]: Path): string {
  return `${category}|${kind}|${section}|${item}`;
}
export function poolKey(category: number, kind: string, identifier: string): string {
  return `${category}|${kind}|${identifier}`;
}
export function samePath(left: Path | undefined, right: Path | undefined): boolean {
  return left?.[0] === right?.[0] && left?.[1] === right?.[1];
}
