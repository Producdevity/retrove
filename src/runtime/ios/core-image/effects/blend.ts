import { union } from "../image/area";
import { Channel, CHANNELS, picture, type Picture } from "../image/raster";
import { NOTHING } from "../image/sources";
import { Key, type FilterOutput, type FilterOutputs } from "./inputs";

/** The formulas of the blend modes are the ones of the PDF specification, 11.3.5. */
const HALF = 0.5;
const QUARTER = 0.25;
const SoftLight = { Cubic: 16, Square: 12, Linear: 4 } as const;
/** The weights the specification gives red, green and blue. */
const Luminance = { Red: 0.3, Green: 0.59, Blue: 0.11 } as const;
type Triple = readonly [number, number, number];
type Blend = (source: Triple, below: Triple) => Triple;

function blended(source: Picture, below: Picture, blend: Blend): Picture {
  return picture(union(source.extent, below.extent), (area) => {
    const over = source.render(area).data,
      raster = below.render(area),
      { data } = raster;
    const colorAt = (pixels: Float32Array, at: number, alpha: number): Triple => [
      (pixels[at] ?? 0) / alpha,
      (pixels[at + Channel.Green] ?? 0) / alpha,
      (pixels[at + Channel.Blue] ?? 0) / alpha,
    ];
    for (let at = 0; at < data.length; at += CHANNELS) {
      const sourceAlpha = over[at + Channel.Alpha] ?? 0,
        belowAlpha = data[at + Channel.Alpha] ?? 0,
        shared = sourceAlpha * belowAlpha;
      const mixed = shared
        ? blend(colorAt(over, at, sourceAlpha), colorAt(data, at, belowAlpha))
        : undefined;
      for (let channel = 0; channel < Channel.Alpha; channel++)
        data[at + channel] =
          (data[at + channel] ?? 0) * (1 - sourceAlpha) +
          (over[at + channel] ?? 0) * (1 - belowAlpha) +
          shared * (mixed?.[channel] ?? 0);
      data[at + Channel.Alpha] = sourceAlpha + belowAlpha - shared;
    }
    return raster;
  });
}
const separate =
  (blend: (source: number, below: number) => number): Blend =>
  ([sr, sg, sb], [br, bg, bb]) => [blend(sr, br), blend(sg, bg), blend(sb, bb)];

const screen = (source: number, below: number) => source + below - source * below;
const hardLight = (source: number, below: number) =>
  source <= HALF ? below * (source + source) : screen(source + source - 1, below);
function softLight(source: number, below: number): number {
  const change = source + source - 1;
  if (source <= HALF) return below + change * below * (1 - below);
  const curve =
    below <= QUARTER
      ? ((SoftLight.Cubic * below - SoftLight.Square) * below + SoftLight.Linear) * below
      : Math.sqrt(below);
  return below + change * (curve - below);
}
function colorDodge(source: number, below: number): number {
  if (below <= 0) return 0;
  return source >= 1 ? 1 : Math.min(1, below / (1 - source));
}
function colorBurn(source: number, below: number): number {
  if (below >= 1) return 1;
  return source <= 0 ? 0 : 1 - Math.min(1, (1 - below) / source);
}

const luminance = ([red, green, blue]: Triple): number =>
  Luminance.Red * red + Luminance.Green * green + Luminance.Blue * blue;
const saturation = (color: Triple): number => Math.max(...color) - Math.min(...color);
const each = ([red, green, blue]: Triple, change: (value: number) => number): Triple => [
  change(red),
  change(green),
  change(blue),
];
function withLuminance(color: Triple, target: number): Triple {
  const change = target - luminance(color),
    moved = each(color, (value) => value + change),
    middle = luminance(moved),
    low = Math.min(...moved),
    high = Math.max(...moved);
  if (low < 0) return each(moved, (value) => middle + ((value - middle) * middle) / (middle - low));
  if (high > 1)
    return each(moved, (value) => middle + ((value - middle) * (1 - middle)) / (high - middle));
  return moved;
}
function withSaturation(color: Triple, target: number): Triple {
  const low = Math.min(...color),
    range = saturation(color);
  return each(color, (value) => (range ? ((value - low) * target) / range : 0));
}

const MODES: Readonly<Record<string, Blend>> = {
  Multiply: separate((source, below) => source * below),
  Screen: separate(screen),
  Overlay: separate((source, below) => hardLight(below, source)),
  Darken: separate((source, below) => Math.min(source, below)),
  Lighten: separate((source, below) => Math.max(source, below)),
  ColorDodge: separate(colorDodge),
  ColorBurn: separate(colorBurn),
  HardLight: separate(hardLight),
  SoftLight: separate(softLight),
  Difference: separate((source, below) => Math.abs(source - below)),
  Exclusion: separate((source, below) => source + below - (source + source) * below),
  Hue: (source, below) =>
    withLuminance(withSaturation(source, saturation(below)), luminance(below)),
  Saturation: (source, below) =>
    withLuminance(withSaturation(below, saturation(source)), luminance(below)),
  Color: (source, below) => withLuminance(source, luminance(below)),
  Luminosity: (source, below) => withLuminance(below, luminance(source)),
};
const output =
  (blend: Blend): FilterOutput =>
  (inputs) => {
    const source = inputs.image(Key.Image);
    return source && blended(source, inputs.image(Key.Background) ?? NOTHING, blend);
  };
export const blendOutputs: FilterOutputs = Object.fromEntries(
  Object.entries(MODES).map(([name, blend]) => [`CI${name}BlendMode`, output(blend)]),
);
