import { curveThrough } from "./tables";
import { Luma } from "./blur";
import { Key, type FilterInputs } from "./inputs";
import { mix } from "./pointwise";
import photoEffects from "./photo-effects.json";
import { IDENTITY, type ColorMatrix, type Curve, type Recipe } from "./recipe";

const HALF = 0.5;
const COLORS = 3;
/** One stop of exposure doubles the light. */
const STOP = 2;
/** The weights of the brightness the effects start from. */
const Light = { Red: 0.2126, Green: 0.7152, Blue: 0.0722 } as const;
const LIGHT = [Light.Red, Light.Green, Light.Blue] as const;
/** Measured on macOS: each color of a full sepia is `gain` times a power of the brightness. */
const SEPIA = [
  { gain: 1, power: 0.78 },
  { gain: 0.989, power: 1.086 },
  { gain: 0.921, power: 1.915 },
] as const;
/** The weights hue-rotate has in SVG for the gray part and, row by row, for the sine. */
const Hue = {
  Gray: { red: 0.213, green: 0.715, blue: 0.072 },
  Sine: [
    { red: -0.213, green: -0.715, blue: 0.928 },
    { red: 0.143, green: 0.14, blue: -0.283 },
    { red: -0.787, green: 0.715, blue: 0.072 },
  ],
} as const;

type Row = readonly number[];
/** Rows of weights for red, green and blue, one for all or one each, that leave alpha alone. */
function weighing(rows: readonly Row[], added: Row = []): ColorMatrix {
  const color = Array.from({ length: COLORS }, (_, channel) => {
    const [red = 0, green = 0, blue = 0] = rows[channel] ?? rows[0] ?? [];
    return [red, green, blue, 0, added[channel] ?? 0];
  });
  return [...color.flat(), ...IDENTITY.slice(-IDENTITY.length / (COLORS + 1))];
}
const scaling = ([red = 1, green = 1, blue = 1]: Row, added?: Row): ColorMatrix =>
  weighing(
    [
      [red, 0, 0],
      [0, green, 0],
      [0, 0, blue],
    ],
    added,
  );
const evenly = (value: number): Row => [value, value, value];

/** Saturation, then brightness, then contrast around middle gray. */
function controls(saturation: number, brightness: number, contrast: number): Recipe {
  const luma = [Luma.Red, Luma.Green, Luma.Blue],
    rows = luma.map((_, row) =>
      luma.map((weight, column) => mix(weight, Number(row === column), saturation) * contrast),
    );
  return { matrix: weighing(rows, evenly((brightness - HALF) * contrast + HALF)) };
}
/** Turns colors around the gray axis without changing their brightness. */
function hue(angle: number): Recipe {
  const cosine = Math.cos(angle),
    sine = Math.sin(angle),
    gray = Object.values(Hue.Gray);
  const rows = Hue.Sine.map((turned, row) =>
    Object.values(turned).map(
      (weight, column) => mix(gray[column] ?? 0, Number(row === column), cosine) + sine * weight,
    ),
  );
  return { matrix: weighing(rows) };
}
/** Lays a color over the brightness, as the overlay blend mode does. */
const overlay =
  (color: number): Curve =>
  (light) =>
    light < HALF ? (light + light) * color : 1 - (1 + 1) * (1 - light) * (1 - color);
interface PhotoEffect extends Pick<Recipe, "power" | "lowest"> {
  readonly weights: readonly Row[];
  /** What five evenly spaced brightnesses become. */
  readonly curves: readonly Row[];
}
/**
 * The photo effects come close to Apple's, whose tables are not published. Mono, Noir, Tonal,
 * Chrome and Instant are fitted to a few measured colors; Fade, Process and Transfer are not.
 */
const photos: Readonly<Record<string, PhotoEffect>> = photoEffects;
const photoRecipes = Object.fromEntries(
  Object.entries(photos).map(([name, { weights, curves, ...rest }]) => {
    const recipe: Recipe = {
      ...rest,
      matrix: weighing(weights),
      curves: curves.map((points) =>
        curveThrough(points.map((value, at) => [at / (points.length - 1), value])),
      ),
    };
    return [name, () => recipe];
  }),
);

/** The filters that change each color by a recipe. */
export const RECIPES: Readonly<Record<string, (inputs: FilterInputs) => Recipe>> = {
  CIColorControls: (inputs) =>
    controls(
      inputs.number(Key.Saturation),
      inputs.number(Key.Brightness),
      inputs.number(Key.Contrast),
    ),
  CIColorInvert: () => ({ matrix: scaling(evenly(-1), evenly(1)) }),
  CIColorMatrix: (inputs) => {
    const bias = inputs.vector("inputBiasVector"),
      rows = ["inputRVector", "inputGVector", "inputBVector", "inputAVector"];
    return {
      matrix: rows.flatMap((key, channel) => {
        const [red = 0, green = 0, blue = 0, alpha = 0] = inputs.vector(key);
        return [red, green, blue, alpha, bias[channel] ?? 0];
      }),
    };
  },
  CIColorMonochrome: (inputs) => ({
    matrix: weighing([LIGHT]),
    curves: inputs.color(Key.Color).slice(0, COLORS).map(overlay),
    share: inputs.number(Key.Intensity),
  }),
  CIColorPosterize: (inputs) => ({
    steps: Math.max(1, Math.round(inputs.number("inputLevels")) - 1),
  }),
  CIExposureAdjust: (inputs) => ({
    matrix: scaling(evenly(Math.pow(STOP, inputs.number(Key.Exposure)))),
  }),
  CIHueAdjust: (inputs) => hue(inputs.number(Key.Angle)),
  CISepiaTone: (inputs) => ({
    matrix: weighing([LIGHT]),
    curves: SEPIA.map(
      ({ gain, power }): Curve =>
        (light) =>
          gain * Math.pow(light, power),
    ),
    share: inputs.number(Key.Intensity),
  }),
  CIWhitePointAdjust: (inputs) => ({ matrix: scaling(inputs.color(Key.Color)) }),
  ...photoRecipes,
};
