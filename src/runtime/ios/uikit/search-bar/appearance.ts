import { WORD_BYTES, floatBits, floatFromBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { structureMethod } from "../host";
import type { UiContext } from "../touch/context";
import { CLASS } from "./constants";

/** Objects set per bar position, state or icon: getter, setter and how many key words follow. */
/** How many words of key follow the value in a setter. */
const Keys = { One: 1, Two: 2 } as const;
const KEYED_OBJECTS: readonly (readonly [string, string, number])[] = [
  [
    "backgroundImageForBarPosition:barMetrics:",
    "setBackgroundImage:forBarPosition:barMetrics:",
    Keys.Two,
  ],
  [
    "scopeBarButtonBackgroundImageForState:",
    "setScopeBarButtonBackgroundImage:forState:",
    Keys.One,
  ],
  [
    "scopeBarButtonDividerImageForLeftSegmentState:rightSegmentState:",
    "setScopeBarButtonDividerImage:forLeftSegmentState:rightSegmentState:",
    Keys.Two,
  ],
  [
    "scopeBarButtonTitleTextAttributesForState:",
    "setScopeBarButtonTitleTextAttributes:forState:",
    Keys.One,
  ],
  ["searchFieldBackgroundImageForState:", "setSearchFieldBackgroundImage:forState:", Keys.One],
  ["imageForSearchBarIcon:state:", "setImage:forSearchBarIcon:state:", Keys.Two],
];
const POSITION_ADJUSTMENT = [
  "positionAdjustmentForSearchBarIcon:",
  "setPositionAdjustment:forSearchBarIcon:",
] as const;
const OFFSET_ROWS = [
  ["searchFieldBackgroundPositionAdjustment", "setSearchFieldBackgroundPositionAdjustment:"],
  ["searchTextPositionAdjustment", "setSearchTextPositionAdjustment:"],
] as const;
const OFFSET_FIELDS = 2;
const NO_OFFSET: readonly number[] = [0, 0];

/** Bar images, title attributes and icon offsets: kept and returned, as nothing draws them. */
export function installSearchAppearance(ctx: UiContext): void {
  const { stored } = ctx;
  const key = (name: string, args: (index: number) => number, from: number, count: number) =>
    `${name}:${Array.from({ length: count }, (_, index) => args(from + index)).join(":")}`;
  const method = ctx.method.bind(ctx);
  for (const [getter, setter, keys] of KEYED_OBJECTS) {
    method(CLASS, false, getter, (self, args) => stored.get(self, key(getter, args, 0, keys)));
    method(CLASS, false, setter, (self, args) =>
      stored.hold(self, key(getter, args, Argument.Second, keys), args(Argument.First)),
    );
  }
  const [adjustment, setAdjustment] = POSITION_ADJUSTMENT;
  method(
    CLASS,
    false,
    adjustment,
    structureMethod((self, args, out) => {
      stored
        .floats(self, key(adjustment, args, 0, Keys.One), NO_OFFSET)
        .forEach((value, index) => ctx.write(out + index * WORD_BYTES, floatBits(value)));
    }),
  );
  method(CLASS, false, setAdjustment, (self, args) => {
    stored.set(
      self,
      key(adjustment, args, OFFSET_FIELDS, Keys.One),
      NO_OFFSET.map((_, index) => floatFromBits(args(index))),
    );
  });
  stored.install(
    CLASS,
    OFFSET_ROWS.map(([name, setter]) => ({
      kind: "floats",
      name,
      setters: [setter],
      fallback: NO_OFFSET,
    })),
  );
}
