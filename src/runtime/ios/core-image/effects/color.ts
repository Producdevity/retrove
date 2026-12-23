import { Channel, type Color } from "../image/raster";
import { Luma } from "./blur";
import { Key, ofImage, type FilterInputs, type FilterOutputs } from "./inputs";
import { curved, recolored, type Kernel } from "./pointwise";
import photoEffects from "./photo-effects.json";

const HALF = 0.5;
const COLORS = 3;
/** One stop of exposure doubles the light. */
const STOP = 2;
const VIBRANCE_STRENGTH = 3;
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
const SEPIA = {
  red: { red: 0.393, green: 0.769, blue: 0.189 },
  green: { red: 0.349, green: 0.686, blue: 0.168 },
  blue: { red: 0.272, green: 0.534, blue: 0.131 },
} as const;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
export const mix = (from: number, to: number, share: number): number => from + (to - from) * share;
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

/** Saturation, then brightness, then contrast around middle gray. */
export const controls =
  (saturation: number, brightness: number, contrast: number): Kernel =>
  (pixels, at) => {
    const luma = lumaAt(pixels, at);
    for (let index = at; index < at + Channel.Alpha; index++) {
      const value = mix(luma, pixels[index] ?? 0, saturation) + brightness;
      pixels[index] = (value - HALF) * contrast + HALF;
    }
  };
/** Turns colors around the gray axis; a third of a turn takes red to green. */
function hueKernel(angle: number): Kernel {
  const cos = Math.cos(angle),
    even = (1 - cos) / COLORS,
    skew = Math.sin(angle) / Math.sqrt(COLORS);
  return colorKernel((red, green, blue) => [
    red * (cos + even) + green * (even - skew) + blue * (even + skew),
    red * (even + skew) + green * (cos + even) + blue * (even - skew),
    red * (even - skew) + green * (even + skew) + blue * (cos + even),
  ]);
}
function matrixKernel(inputs: FilterInputs): Kernel {
  const rows = ["inputRVector", "inputGVector", "inputBVector", "inputAVector"].map((key) =>
      inputs.vector(key),
    ),
    bias = inputs.vector("inputBiasVector");
  return (pixels, at) => {
    const color = [0, 0, 0, 0].map((_, channel) => pixels[at + channel] ?? 0);
    rows.forEach((row, channel) => {
      pixels[at + channel] = color.reduce(
        (sum, value, index) => sum + value * (row[index] ?? 0),
        bias[channel] ?? 0,
      );
    });
  };
}
const tinted = (
  target: (red: number, green: number, blue: number) => Triple,
  share: number,
): Kernel =>
  colorKernel((red, green, blue) => {
    const [r, g, b] = target(red, green, blue);
    return [mix(red, r, share), mix(green, g, share), mix(blue, b, share)];
  });
const lumaOf = (red: number, green: number, blue: number): number =>
  Luma.Red * red + Luma.Green * green + Luma.Blue * blue;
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
const sepia =
  ({ red, green, blue }: { red: number; green: number; blue: number }) =>
  (r: number, g: number, b: number) =>
    clamp01(red * r + green * g + blue * b);

const adjustments: FilterOutputs = {
  CIColorControls: ofImage((source, inputs) =>
    recolored(
      source,
      controls(
        inputs.number(Key.Saturation),
        inputs.number(Key.Brightness),
        inputs.number(Key.Contrast),
      ),
    ),
  ),
  CIExposureAdjust: ofImage((source, inputs) => {
    const gain = Math.pow(STOP, inputs.number(Key.Exposure));
    return recolored(
      source,
      curved((value) => value * gain),
    );
  }),
  CIGammaAdjust: ofImage((source, inputs) => {
    const power = inputs.number("inputPower");
    return recolored(
      source,
      curved((value) => Math.pow(Math.max(0, value), power)),
    );
  }),
  CIHueAdjust: ofImage((source, inputs) => recolored(source, hueKernel(inputs.number(Key.Angle)))),
  CIVibrance: ofImage((source, inputs) => {
    const amount = inputs.number("inputAmount") * VIBRANCE_STRENGTH;
    return recolored(
      source,
      colorKernel((red, green, blue) => {
        // The further a color is from gray, the less it changes.
        const high = Math.max(red, green, blue),
          share = -amount * (high - (red + green + blue) / COLORS);
        return [mix(red, high, share), mix(green, high, share), mix(blue, high, share)];
      }),
    );
  }),
  CIWhitePointAdjust: ofImage((source, inputs) => {
    const [r, g, b] = inputs.color(Key.Color);
    return recolored(
      source,
      colorKernel((red, green, blue) => [red * r, green * g, blue * b]),
    );
  }),
  CIColorMatrix: ofImage((source, inputs) => recolored(source, matrixKernel(inputs))),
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
  CIColorInvert: ofImage((source) =>
    recolored(
      source,
      curved((value) => 1 - value),
    ),
  ),
  CIColorMonochrome: ofImage((source, inputs) => {
    const [r, g, b] = inputs.color(Key.Color);
    const shade = (red: number, green: number, blue: number): Triple => {
      const luma = lumaOf(red, green, blue);
      return [luma * r, luma * g, luma * b];
    };
    return recolored(source, tinted(shade, inputs.number(Key.Intensity)));
  }),
  CISepiaTone: ofImage((source, inputs) => {
    const [red, green, blue] = [sepia(SEPIA.red), sepia(SEPIA.green), sepia(SEPIA.blue)];
    return recolored(
      source,
      tinted(
        (r, g, b) => [red(r, g, b), green(r, g, b), blue(r, g, b)],
        inputs.number(Key.Intensity),
      ),
    );
  }),
  CIFalseColor: ofImage((source, inputs) =>
    recolored(source, falseColor(inputs.color("inputColor0"), inputs.color("inputColor1"))),
  ),
  CIColorPosterize: ofImage((source, inputs) => {
    const steps = Math.max(1, Math.round(inputs.number("inputLevels")) - 1);
    return recolored(
      source,
      curved((value) => Math.round(clamp01(value) * steps) / steps),
    );
  }),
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

interface PhotoEffect {
  readonly saturation: number;
  readonly contrast: number;
  readonly brightness: number;
  /** What red, green and blue are multiplied by at the end. */
  readonly tint: readonly number[];
}
/** The looks of the photo effects, close to Apple's, whose tables are not published. */
const photos: Readonly<Record<string, PhotoEffect>> = photoEffects;
const photoOutputs: FilterOutputs = Object.fromEntries(
  Object.entries(photos).map(([name, { saturation, contrast, brightness, tint }]) => {
    const tone = controls(saturation, brightness, contrast);
    const kernel: Kernel = (pixels, at) => {
      tone(pixels, at);
      for (let channel = 0; channel < Channel.Alpha; channel++)
        pixels[at + channel] = clamp01(pixels[at + channel] ?? 0) * (tint[channel] ?? 1);
    };
    return [name, ofImage((source) => recolored(source, kernel))];
  }),
);

export const colorOutputs: FilterOutputs = { ...adjustments, ...effects, ...photoOutputs };
