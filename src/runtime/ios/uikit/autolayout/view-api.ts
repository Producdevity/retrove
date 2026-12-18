import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { structureMethod } from "../host";
import type { UiContext } from "../touch/context";
import { Attribute, Axis, NO_INTRINSIC_METRIC } from "./attributes";
import {
  COMPRESSION_KEY,
  DEFAULT_COMPRESSION,
  DEFAULT_HUGGING,
  HUGGING_KEY,
  type AutoLayout,
} from "./engine";

const VIEW = "UIView";
const BOOL_MASK = 0xff;
const SIZE_WORDS = 2;
const INSET_WORDS = 4;
const AXES = 2;
const Inset = { Top: 0, Left: 1, Bottom: 2, Right: 3 } as const;
const HORIZONTAL_ATTRIBUTES: readonly number[] = [
  Attribute.Left,
  Attribute.Right,
  Attribute.Leading,
  Attribute.Trailing,
  Attribute.CenterX,
  Attribute.Width,
];

function put(ctx: UiContext, out: number, values: readonly number[]): void {
  values.forEach((value, index) => ctx.write(out + index * WORD_BYTES, floatBits(value)));
}

function installPriorities(ctx: UiContext, layout: AutoLayout): void {
  const { method, stored } = ctx;
  for (const [getter, setter, key, fallback] of [
    [
      "contentHuggingPriorityForAxis:",
      "setContentHuggingPriority:forAxis:",
      HUGGING_KEY,
      DEFAULT_HUGGING,
    ],
    [
      "contentCompressionResistancePriorityForAxis:",
      "setContentCompressionResistancePriority:forAxis:",
      COMPRESSION_KEY,
      DEFAULT_COMPRESSION,
    ],
  ] as const) {
    method(VIEW, false, getter, (self, args) =>
      stored.get(self, `${key}${args(Argument.First) % AXES}`, floatBits(fallback)),
    );
    method(VIEW, false, setter, (self, args) => {
      stored.set(self, `${key}${args(Argument.Second) % AXES}`, args(Argument.First));
      layout.invalidate(self);
    });
  }
}

function installInsets(ctx: UiContext): void {
  const { method } = ctx;
  const insets = async (self: number): Promise<number[]> =>
    (await ctx.sendStructure(self, "alignmentRectInsets", [], INSET_WORDS)).map(floatFromBits);
  method(
    VIEW,
    false,
    "alignmentRectInsets",
    structureMethod((_self, _args, out) => put(ctx, out, [0, 0, 0, 0])),
  );
  const rectangle = (args: (index: number) => number): number[] =>
    [Argument.First, Argument.Second, Argument.Third, Argument.Fourth].map((index) =>
      floatFromBits(args(index)),
    );
  for (const [selector, sign] of [
    ["alignmentRectForFrame:", 1],
    ["frameForAlignmentRect:", -1],
  ] as const)
    method(
      VIEW,
      false,
      selector,
      structureMethod(async (self, args, out) => {
        const [x = 0, y = 0, width = 0, height = 0] = rectangle(args);
        const inset = await insets(self);
        const at = (side: number): number => sign * (inset[side] ?? 0);
        put(ctx, out, [
          x + at(Inset.Left),
          y + at(Inset.Top),
          width - at(Inset.Left) - at(Inset.Right),
          height - at(Inset.Top) - at(Inset.Bottom),
        ]);
      }),
    );
}

/** The UIView side of Auto Layout: holding constraints, updating them and measuring a fit. */
export function installViewConstraints(ctx: UiContext, layout: AutoLayout): void {
  const { method, kit, collections } = ctx;
  const { constraints } = layout;
  method(VIEW, false, "translatesAutoresizingMaskIntoConstraints", (self) =>
    Number(!kit.data(self).constraintBased),
  );
  method(VIEW, false, "setTranslatesAutoresizingMaskIntoConstraints:", (self, args) => {
    kit.data(self).constraintBased = !(args(Argument.First) & BOOL_MASK);
    layout.invalidate(self);
  });
  method(VIEW, false, "addConstraint:", (self, args) =>
    layout.install(self, args(Argument.First), true),
  );
  method(VIEW, false, "addConstraints:", async (self, args) => {
    for (const pointer of collections.items(args(Argument.First)))
      await layout.install(self, pointer, true);
  });
  method(VIEW, false, "removeConstraint:", (self, args) =>
    layout.uninstall(self, args(Argument.First)),
  );
  method(VIEW, false, "removeConstraints:", async (self, args) => {
    for (const pointer of [...collections.items(args(Argument.First))])
      await layout.uninstall(self, pointer);
  });
  method(VIEW, false, "constraints", (self) => collections.array([...constraints.held(self)]));
  method(VIEW, false, "constraintsAffectingLayoutForAxis:", (self, args) => {
    const vertical = args(Argument.First) === Axis.Vertical;
    const found: number[] = [];
    for (let at = self; at; at = kit.data(at).parent)
      for (const pointer of constraints.held(at)) {
        const constraint = constraints.get(pointer);
        const involved =
          constraint &&
          [
            [constraint.firstItem, constraint.firstAttribute],
            [constraint.secondItem, constraint.secondAttribute],
          ].some(
            ([item, attribute]) =>
              item === self && HORIZONTAL_ATTRIBUTES.includes(attribute ?? 0) !== vertical,
          );
        if (involved) found.push(pointer);
      }
    return collections.array(found);
  });
  method(VIEW, false, "setNeedsUpdateConstraints", (self) => layout.flag(self));
  method(VIEW, false, "needsUpdateConstraints", (self) => Number(layout.flagged(self)));
  method(VIEW, false, "updateConstraints", (self) => layout.cleared(self));
  method(VIEW, false, "updateConstraintsIfNeeded", (self) => layout.update(self));
  method(VIEW, false, "invalidateIntrinsicContentSize", (self) => layout.invalidate(self));
  method(VIEW, false, "exerciseAmbiguityInLayout", () => undefined);
  method(VIEW, false, "hasAmbiguousLayout", () => 0);
  method(VIEW, true, "requiresConstraintBasedLayout", () => 0);
  method(VIEW, false, "viewForBaselineLayout", (self) => self);
  method(
    VIEW,
    false,
    "intrinsicContentSize",
    structureMethod((_self, _args, out) =>
      put(ctx, out, Array(SIZE_WORDS).fill(NO_INTRINSIC_METRIC)),
    ),
  );
  method(
    VIEW,
    false,
    "systemLayoutSizeFittingSize:",
    structureMethod(async (self, args, out) => {
      const [width, height] = await layout.fitting(
        self,
        floatFromBits(args(Argument.First)),
        floatFromBits(args(Argument.Second)),
      );
      put(ctx, out, [width, height]);
    }),
  );
  installPriorities(ctx, layout);
  installInsets(ctx);
}
