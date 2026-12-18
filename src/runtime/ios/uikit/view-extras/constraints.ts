import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { structureMethod } from "../host";
import type { UiContext } from "../touch/context";

const VIEW = "UIView";
const NO_INTRINSIC_METRIC = -1;
/** UILayoutPriorityDefaultLow and UILayoutPriorityDefaultHigh. */
const DEFAULT_HUGGING = 250;
const DEFAULT_COMPRESSION = 750;
const AXES = 2;
const RECTANGLE_WORDS = [Argument.First, Argument.Second, Argument.Third, Argument.Fourth];

/**
 * Auto Layout has no solver here: views keep their frames, so the constraint list is empty and
 * the values an app sets are remembered. Adding a constraint stays unsupported.
 */
export function installConstraintStubs(ctx: UiContext): void {
  const { method, stored, collections, kit } = ctx;
  stored.install(VIEW, [
    { kind: "word", name: "translatesAutoresizingMaskIntoConstraints", fallback: 1 },
  ]);
  for (const selector of [
    "setNeedsUpdateConstraints",
    "updateConstraints",
    "updateConstraintsIfNeeded",
    "invalidateIntrinsicContentSize",
    "exerciseAmbiguityInLayout",
  ])
    method(VIEW, false, selector, () => undefined);
  for (const selector of ["needsUpdateConstraints", "hasAmbiguousLayout"])
    method(VIEW, false, selector, () => 0);
  method(VIEW, true, "requiresConstraintBasedLayout", () => 0);
  for (const selector of ["constraints", "constraintsAffectingLayoutForAxis:"])
    method(VIEW, false, selector, () => collections.array([]));
  method(VIEW, false, "viewForBaselineLayout", (self) => self);
  const structure = (selector: string, write: (self: number, out: number) => void) =>
    method(
      VIEW,
      false,
      selector,
      structureMethod((self, _args, out) => write(self, out)),
    );
  const put = (out: number, values: readonly number[]) =>
    values.forEach((value, index) => ctx.write(out + index * WORD_BYTES, floatBits(value)));
  structure("intrinsicContentSize", (_self, out) =>
    put(out, [NO_INTRINSIC_METRIC, NO_INTRINSIC_METRIC]),
  );
  structure("alignmentRectInsets", (_self, out) => put(out, [0, 0, 0, 0]));
  structure("systemLayoutSizeFittingSize:", (self, out) => {
    const [, , width, height] = kit.data(self).bounds;
    put(out, [width, height]);
  });
  for (const selector of ["alignmentRectForFrame:", "frameForAlignmentRect:"])
    method(
      VIEW,
      false,
      selector,
      structureMethod((_self, args, out) =>
        put(
          out,
          RECTANGLE_WORDS.map((index) => floatFromBits(args(index))),
        ),
      ),
    );
  for (const [getter, setter, prefix, fallback] of [
    [
      "contentHuggingPriorityForAxis:",
      "setContentHuggingPriority:forAxis:",
      "hugging",
      DEFAULT_HUGGING,
    ],
    [
      "contentCompressionResistancePriorityForAxis:",
      "setContentCompressionResistancePriority:forAxis:",
      "compression",
      DEFAULT_COMPRESSION,
    ],
  ] as const) {
    method(VIEW, false, getter, (self, args) =>
      stored.get(self, `${prefix}${args(Argument.First) % AXES}`, floatBits(fallback)),
    );
    method(VIEW, false, setter, (self, args) => {
      stored.set(self, `${prefix}${args(Argument.Second) % AXES}`, args(Argument.First));
    });
  }
}
