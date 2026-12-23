import type { GuestArguments } from "../../ios/objc/host";
import type { SpaceModel } from "./quartz-types";
export const ColorSpaceModel = {
  Unknown: -1,
  Monochrome: 0,
  RGB: 1,
  CMYK: 2,
  Lab: 3,
  Indexed: 5,
  Pattern: 6,
} as const;
export const ColorComponents = { Monochrome: 1, RGB: 3 } as const;
const NAMED_MODELS: Readonly<Record<SpaceModel, number>> = {
  cmyk: ColorSpaceModel.CMYK,
  lab: ColorSpaceModel.Lab,
  indexed: ColorSpaceModel.Indexed,
  pattern: ColorSpaceModel.Pattern,
};
interface ColorSpaceHost {
  components(pointer: number): number | undefined;
  model(pointer: number): SpaceModel | undefined;
}
export function colorSpaceImports(host: ColorSpaceHost) {
  return {
    _CGColorSpaceGetModel: (args: GuestArguments) => {
      const model = host.model(args(0));
      if (model) return NAMED_MODELS[model];
      switch (host.components(args(0))) {
        case ColorComponents.Monochrome:
          return ColorSpaceModel.Monochrome;
        case ColorComponents.RGB:
          return ColorSpaceModel.RGB;
        default:
          return ColorSpaceModel.Unknown;
      }
    },
    _CGColorSpaceGetNumberOfComponents: (args: GuestArguments) => host.components(args(0)) ?? 0,
  };
}
