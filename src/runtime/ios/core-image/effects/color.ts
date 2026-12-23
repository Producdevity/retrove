import { Channel, type Color } from "../image/raster";
import { Luma } from "./blur";
import { ofImage, type FilterOutputs } from "./inputs";
import { curved, mix, recolored, type Kernel } from "./pointwise";
import { adjusted } from "./recipe";
import { RECIPES } from "./recipes";

const COLORS = 3;
/** The coefficients of a cubic in CIColorPolynomial. */
const Power = { Square: 2, Cube: 3 } as const;
/** The transfer curve of sRGB. */
const Srgb = {
  LinearLimit: 0.0031308,
  EncodedLimit: 0.04045,
  Slope: 12.92,
  Offset: 0.055,
  Gamma: 2.4,
} as const;
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const lumaAt = (pixels: Float32Array, at: number): number =>
  Luma.Red * (pixels[at] ?? 0) +
  Luma.Green * (pixels[at + Channel.Green] ?? 0) +
  Luma.Blue * (pixels[at + Channel.Blue] ?? 0);
type Triple = readonly [number, number, number];
/** A kernel that turns a color into another one. */
const colorKernel =
  (change: (red: number, green: number, blue: number) => Triple): Kernel =>
  (pixels, at) => {
    const [red, green, blue] = change(
      pixels[at] ?? 0,
      pixels[at + Channel.Green] ?? 0,
      pixels[at + Channel.Blue] ?? 0,
    );
    pixels[at] = red;
    pixels[at + Channel.Green] = green;
    pixels[at + Channel.Blue] = blue;
  };

const between = (from: Color, to: Color, share: number): Color => [
  mix(from[Channel.Red], to[Channel.Red], share),
  mix(from[Channel.Green], to[Channel.Green], share),
  mix(from[Channel.Blue], to[Channel.Blue], share),
  mix(from[Channel.Alpha], to[Channel.Alpha], share),
];
function falseColor(from: Color, to: Color): Kernel {
  return (pixels, at) => {
    const color = between(from, to, clamp01(lumaAt(pixels, at)));
    for (let channel = 0; channel < Channel.Alpha; channel++)
      pixels[at + channel] = color[channel] ?? 0;
    pixels[at + Channel.Alpha] = (pixels[at + Channel.Alpha] ?? 0) * color[Channel.Alpha];
  };
}
/** How vibrance depends on the color; the numbers are fitted to colors measured on macOS. */
const Vibrance = { Protected: 0.15, Spared: 0.85, Dull: 0.4, Fullness: 3 } as const;
/**
 * Takes colors towards their mean or away from it. Vivid colors gain little and lose much, and
 * the hues of skin hardly change.
 */
function vibrance(amount: number): Kernel {
  const strength = amount < 0 ? amount : 1 - Math.pow(1 - Math.min(1, amount), Vibrance.Fullness);
  return colorKernel((red, green, blue) => {
    const mean = (red + green + blue) / COLORS,
      range = Math.max(red, green, blue) - Math.min(red, green, blue);
    if (range <= 0 || mean <= 0) return [red, green, blue];
    const skin = clamp01(Math.min(red - green, green + green - blue) / mean),
      open = mix(Vibrance.Spared, Vibrance.Protected, skin),
      reach = amount < 0 ? mix(Vibrance.Dull, 1, range) : Math.max(0, 1 - range),
      scale = 1 + strength * open * reach;
    return [mix(mean, red, scale), mix(mean, green, scale), mix(mean, blue, scale)];
  });
}

const adjustments: FilterOutputs = {
  CIGammaAdjust: ofImage((source, inputs) => {
    const power = inputs.number("inputPower");
    return recolored(
      source,
      curved((value) => Math.pow(Math.max(0, value), power)),
    );
  }),
  CIVibrance: ofImage((source, inputs) =>
    recolored(source, vibrance(inputs.number("inputAmount"))),
  ),
  CIColorClamp: ofImage((source, inputs) => {
    const low = inputs.vector("inputMinComponents"),
      high = inputs.vector("inputMaxComponents");
    return recolored(source, (pixels, at) => {
      for (let channel = 0; channel <= Channel.Alpha; channel++)
        pixels[at + channel] = Math.min(
          high[channel] ?? 1,
          Math.max(low[channel] ?? 0, pixels[at + channel] ?? 0),
        );
    });
  }),
  CIColorPolynomial: ofImage((source, inputs) => {
    const curves = ["Red", "Green", "Blue", "Alpha"].map((name) =>
      inputs.vector(`input${name}Coefficients`),
    );
    return recolored(source, (pixels, at) =>
      curves.forEach((curve, channel) => {
        const value = pixels[at + channel] ?? 0;
        pixels[at + channel] =
          (curve[0] ?? 0) +
          value *
            ((curve[1] ?? 0) +
              value * ((curve[Power.Square] ?? 0) + value * (curve[Power.Cube] ?? 0)));
      }),
    );
  }),
  CILinearToSRGBToneCurve: ofImage((source) =>
    recolored(
      source,
      curved((value) =>
        value <= Srgb.LinearLimit
          ? value * Srgb.Slope
          : (1 + Srgb.Offset) * Math.pow(value, 1 / Srgb.Gamma) - Srgb.Offset,
      ),
    ),
  ),
  CISRGBToneCurveToLinear: ofImage((source) =>
    recolored(
      source,
      curved((value) =>
        value <= Srgb.EncodedLimit
          ? value / Srgb.Slope
          : Math.pow((value + Srgb.Offset) / (1 + Srgb.Offset), Srgb.Gamma),
      ),
    ),
  ),
};

const effects: FilterOutputs = {
  CIFalseColor: ofImage((source, inputs) =>
    recolored(source, falseColor(inputs.color("inputColor0"), inputs.color("inputColor1"))),
  ),
  CIMaskToAlpha: ofImage((source) =>
    recolored(source, (pixels, at) => {
      const luma = lumaAt(pixels, at) * (pixels[at + Channel.Alpha] ?? 0);
      pixels.fill(1, at, at + Channel.Alpha);
      pixels[at + Channel.Alpha] = luma;
    }),
  ),
  CIMaximumComponent: ofImage((source) =>
    recolored(
      source,
      colorKernel((red, green, blue) => {
        const high = Math.max(red, green, blue);
        return [high, high, high];
      }),
    ),
  ),
  CIMinimumComponent: ofImage((source) =>
    recolored(
      source,
      colorKernel((red, green, blue) => {
        const low = Math.min(red, green, blue);
        return [low, low, low];
      }),
    ),
  ),
};

const recipeOutputs: FilterOutputs = Object.fromEntries(
  Object.entries(RECIPES).map(([name, recipe]) => [
    name,
    ofImage((source, inputs) => adjusted(source, recipe(inputs))),
  ]),
);

export const colorOutputs: FilterOutputs = { ...adjustments, ...effects, ...recipeOutputs };
