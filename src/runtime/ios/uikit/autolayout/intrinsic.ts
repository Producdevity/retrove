import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { structureMethod } from "../host";
import type { UiContext } from "../touch/context";
import { NO_INTRINSIC_METRIC } from "./attributes";

const SIZE_WORDS = 2;
const PREFERRED_WIDTH = "preferredMaxLayoutWidth";
const UNRESTRICTED = 0;
/** UITextBorderStyleRoundedRect. */
const ROUNDED_BORDER = 3;
const ROUNDED_FIELD_HEIGHT = 30;
const PLAIN_FIELD_HEIGHT = 22;

type Size = readonly [width: number, height: number];
/** Control sizes as UIKit draws them on iOS 7. */
const Metric = {
  SwitchWidth: 51,
  SwitchHeight: 31,
  StepperWidth: 94,
  StepperHeight: 29,
  SliderHeight: 23,
  SegmentedHeight: 29,
  ProgressHeight: 2,
} as const;
/** Controls whose size does not depend on their content. */
const FIXED_CONTROLS: ReadonlyArray<readonly [string, Size]> = [
  ["UISwitch", [Metric.SwitchWidth, Metric.SwitchHeight]],
  ["UIStepper", [Metric.StepperWidth, Metric.StepperHeight]],
  ["UISlider", [NO_INTRINSIC_METRIC, Metric.SliderHeight]],
  ["UISegmentedControl", [NO_INTRINSIC_METRIC, Metric.SegmentedHeight]],
  ["UIProgressView", [NO_INTRINSIC_METRIC, Metric.ProgressHeight]],
];

/** intrinsicContentSize of the widgets that have one. */
export function installIntrinsicSizes(ctx: UiContext, invalidate: (view: number) => void): void {
  const { method, kit, services, stored, names } = ctx;
  const define = (className: string, size: (self: number) => Size | Promise<Size>): void => {
    if (!names.has(className)) return;
    method(
      className,
      false,
      "intrinsicContentSize",
      structureMethod(async (self, _args, out) => {
        const [width, height] = await size(self);
        ctx.write(out, floatBits(width));
        ctx.write(out + WORD_BYTES, floatBits(height));
      }),
    );
  };
  stored.install("UILabel", [{ kind: "word", name: PREFERRED_WIDTH, fallback: floatBits(0) }]);
  method("UILabel", false, "setPreferredMaxLayoutWidth:", (self, args) => {
    stored.set(self, PREFERRED_WIDTH, args(Argument.First));
    invalidate(self);
  });
  define("UILabel", (self) => {
    const width = floatFromBits(stored.get(self, PREFERRED_WIDTH, floatBits(0)));
    const [measured, height] = services.textViews
      .get()
      .size(self, width > UNRESTRICTED ? width : undefined);
    return [Math.ceil(measured), Math.ceil(height)];
  });
  define("UIButton", async (self) => {
    const [width = 0, height = 0] = await ctx.sendStructure(
      self,
      "sizeThatFits:",
      [0, 0],
      SIZE_WORDS,
    );
    return [Math.ceil(floatFromBits(width)), Math.ceil(floatFromBits(height))];
  });
  define("UIImageView", (self) => {
    const { image } = kit.data(self);
    return image
      ? services.imageViews.get().size(image)
      : [NO_INTRINSIC_METRIC, NO_INTRINSIC_METRIC];
  });
  define("UITextField", async (self) => {
    const style = Number(await ctx.send(self, "borderStyle"));
    return [
      NO_INTRINSIC_METRIC,
      style === ROUNDED_BORDER ? ROUNDED_FIELD_HEIGHT : PLAIN_FIELD_HEIGHT,
    ];
  });
  for (const [className, size] of FIXED_CONTROLS) define(className, () => size);
}
