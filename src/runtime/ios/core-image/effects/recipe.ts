import { Channel, CHANNELS, picture, type Picture } from "../image/raster";

/** Rows for red, green, blue and alpha: the weights of these four, then what is added. */
export type ColorMatrix = readonly number[];
export type Curve = (value: number) => number;
/**
 * A change of straight colors, step by step in the order of its fields. It is all a filter says
 * about itself, so that the loop below and the shader for SpriteKit's nodes make the same of it.
 */
export interface Recipe {
  /** Colors are mixed as this power of theirs, and the root is taken afterwards. */
  readonly power?: number;
  readonly matrix?: ColorMatrix;
  /** How much of the lowest of red, green and blue joins each of them. */
  readonly lowest?: number;
  /** One curve for all colors or one for each, from 0 to 1. */
  readonly curves?: readonly Curve[];
  /** How many even steps lie between 0 and 1; without it colors are smooth. */
  readonly steps?: number;
  /** How much of the result replaces the color. */
  readonly share?: number;
}

export const IDENTITY: ColorMatrix = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];
/** The parts of a sampled curve; a multiple of 255, so that every byte has its exact value. */
export const CURVE_PARTS = 1020;
/** Rounds to the nearest step, and up in the middle even if a 32-bit float is a little low. */
export const HALF_STEP = 0.50001;

/** The curves at every part, with four values each as in a texture. */
export function sampled(curves: readonly Curve[]): Float32Array {
  const table = new Float32Array((CURVE_PARTS + 1) * CHANNELS);
  for (let channel = 0; channel < Channel.Alpha; channel++) {
    const curve = curves[channel] ?? curves[0];
    for (let part = 0; curve && part <= CURVE_PARTS; part++)
      table[part * CHANNELS + channel] = curve(part / CURVE_PARTS);
  }
  return table;
}
const clamp = (value: number): number => (value > 0 ? (value < 1 ? value : 1) : 0);

/** Curves that are read from samples where there are more pixels than those. */
class Curves {
  readonly #table: Float32Array | undefined;
  constructor(
    private readonly curves: readonly Curve[],
    pixels: number,
  ) {
    this.#table = pixels > CURVE_PARTS ? sampled(curves) : undefined;
  }
  at(value: number, channel: number): number {
    const inside = clamp(value),
      place = inside * CURVE_PARTS,
      part = Math.floor(place),
      table = this.#table;
    // Below the first sample a root is too steep for a straight line.
    if (!table || (part === 0 && inside > 0))
      return (this.curves[channel] ?? this.curves[0])?.(inside) ?? inside;
    const at = part * CHANNELS + channel,
      low = table[at] ?? 0;
    return part === place ? low : low + ((table[at + CHANNELS] ?? 0) - low) * (place - part);
  }
}

/** A recipe made ready for many pixels. */
interface Work extends Required<Pick<Recipe, "matrix" | "power" | "lowest" | "steps" | "share">> {
  readonly bend: Curves | undefined;
  readonly curves: Curves | undefined;
}
function prepared(recipe: Recipe, pixels: number): Work {
  const { matrix = IDENTITY, power = 1, lowest = 0, steps = 0, share = 1, curves } = recipe;
  return {
    ...{ matrix, power, lowest, steps, share },
    bend: power === 1 ? undefined : new Curves([(value) => Math.pow(value, power)], pixels),
    curves: curves && new Curves(curves, pixels),
  };
}
/** Changes some premultiplied pixels in place; short runs let the engine optimize the loop. */
function adjustRun(data: Float32Array, from: number, to: number, work: Work): void {
  const { matrix, power, lowest, steps, share, bend, curves } = work,
    [rr = 0, rg = 0, rb = 0, ra = 0, r1 = 0, gr = 0, gg = 0, gb = 0, ga = 0, g1 = 0] = matrix,
    [br = 0, bg = 0, bb = 0, ba = 0, b1 = 0, ar = 0, ag = 0, ab = 0, aa = 0, a1 = 0] = matrix.slice(
      matrix.length >> 1,
    );
  for (let at = from; at < to; at += CHANNELS) {
    const alpha = data[at + Channel.Alpha] ?? 0,
      straight = alpha > 0 ? 1 / alpha : 1,
      red = (data[at] ?? 0) * straight,
      green = (data[at + Channel.Green] ?? 0) * straight,
      blue = (data[at + Channel.Blue] ?? 0) * straight;
    const r = bend ? bend.at(red, 0) : red,
      g = bend ? bend.at(green, 0) : green,
      b = bend ? bend.at(blue, 0) : blue;
    const low = lowest && lowest * Math.min(r, g, b),
      shown = clamp(ar * r + ag * g + ab * b + aa * alpha + a1);
    let toRed = rr * r + rg * g + rb * b + ra * alpha + r1 + low,
      toGreen = gr * r + gg * g + gb * b + ga * alpha + g1 + low,
      toBlue = br * r + bg * g + bb * b + ba * alpha + b1 + low;
    if (bend) {
      const gray = toRed === toGreen && toRed === toBlue;
      toRed = Math.pow(Math.max(0, toRed), 1 / power);
      toGreen = gray ? toRed : Math.pow(Math.max(0, toGreen), 1 / power);
      toBlue = gray ? toRed : Math.pow(Math.max(0, toBlue), 1 / power);
    }
    if (curves) {
      toRed = curves.at(toRed, Channel.Red);
      toGreen = curves.at(toGreen, Channel.Green);
      toBlue = curves.at(toBlue, Channel.Blue);
    }
    if (steps) {
      toRed = Math.floor(clamp(toRed) * steps + HALF_STEP) / steps;
      toGreen = Math.floor(clamp(toGreen) * steps + HALF_STEP) / steps;
      toBlue = Math.floor(clamp(toBlue) * steps + HALF_STEP) / steps;
    }
    data[at] = (red + (toRed - red) * share) * shown;
    data[at + Channel.Green] = (green + (toGreen - green) * share) * shown;
    data[at + Channel.Blue] = (blue + (toBlue - blue) * share) * shown;
    data[at + Channel.Alpha] = shown;
  }
}
/** A picture with a recipe applied inside its extent. */
export const adjusted = (source: Picture, recipe: Recipe): Picture =>
  picture(source.extent, (area) => {
    const raster = source.render(area),
      { data } = raster,
      row = raster.width * CHANNELS,
      work = prepared(recipe, data.length / CHANNELS);
    for (let at = 0; at < data.length; at += row) adjustRun(data, at, at + row, work);
    return raster;
  });
