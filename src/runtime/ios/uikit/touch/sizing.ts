import { floatBits, floatFromBits, GeometryField } from "../../abi/scalars";
import type { UiContext } from "./context";
import { pointMethod } from "./helpers";
import type { Point } from "./view-data";

const SIZE_WORDS = 2;

/** UIView's sizing: a view keeps its size unless its class or the app suggests another. */
export function installSizing(ctx: UiContext): void {
  const { method, kit, services } = ctx;
  const size = (self: number): Point => {
    const { bounds } = kit.data(self);
    return [bounds[GeometryField.Width], bounds[GeometryField.Height]];
  };
  method("UIView", false, "sizeThatFits:", pointMethod(ctx, size));
  method(
    "UIImageView",
    false,
    "sizeThatFits:",
    pointMethod(ctx, (self) => {
      const { image } = kit.data(self);
      const [width, height] = image ? services.imageViews.get().size(image) : size(self);
      return [width, height];
    }),
  );
  method("UIView", false, "sizeToFit", async (self) => {
    const [width = 0, height = 0] = await ctx.sendStructure(
      self,
      "sizeThatFits:",
      size(self).map(floatBits),
      SIZE_WORDS,
    );
    const [x, y] = kit.data(self).frame;
    await ctx.send(self, "setFrame:", [
      floatBits(x),
      floatBits(y),
      ...[width, height].map((value) => floatBits(Math.ceil(floatFromBits(value)))),
    ]);
  });
}
