import type { AffineTransform } from "../../../graphics/core-graphics/affine";
import type { Color, Picture } from "../image/raster";

/** The values of a filter's inputs, with its defaults where the app set none. */
export interface FilterInputs {
  image(key: string): Picture | undefined;
  number(key: string): number;
  vector(key: string): readonly number[];
  color(key: string): Color;
  transform(key: string): AffineTransform;
  bytes(key: string): Uint8Array | undefined;
  text(key: string): string;
}
/** Computes the output image; undefined when an input it cannot do without is missing. */
export type FilterOutput = (inputs: FilterInputs) => Picture | undefined;
export type FilterOutputs = Readonly<Record<string, FilterOutput>>;

export const Key = {
  Image: "inputImage",
  Background: "inputBackgroundImage",
  Mask: "inputMaskImage",
  Target: "inputTargetImage",
  Gradient: "inputGradientImage",
  Angle: "inputAngle",
  AspectRatio: "inputAspectRatio",
  Brightness: "inputBrightness",
  Center: "inputCenter",
  Color: "inputColor",
  Contrast: "inputContrast",
  Exposure: "inputEV",
  Intensity: "inputIntensity",
  Radius: "inputRadius",
  Saturation: "inputSaturation",
  Scale: "inputScale",
  Sharpness: "inputSharpness",
  Time: "inputTime",
  Transform: "inputTransform",
  Width: "inputWidth",
} as const;

/** A filter that only makes something of `inputImage`. */
export const ofImage =
  (apply: (source: Picture, inputs: FilterInputs) => Picture | undefined): FilterOutput =>
  (inputs) => {
    const source = inputs.image(Key.Image);
    return source && apply(source, inputs);
  };
