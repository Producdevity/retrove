import { intersection, isEmpty, outset, type Area } from "../image/area";
import {
  blank,
  Channel,
  CHANNELS,
  cropped,
  picture,
  type Picture,
  type Raster,
} from "../image/raster";
import { clamped } from "../image/sampling";

/** Standard deviations a blur reaches. */
const REACH = 3;
/** Below this deviation, the exact kernel is short enough to use. */
const EXACT_LIMIT = 1.25;
const BOXES = 3;
/** From the variance of a box, (width² - 1) / 12. */
const BOX_SCALE = 12;
const BOX_EDGE = 6;
const SQUARE = 2;
/** What reaches further than this would take more memory than a page has. */
const LARGEST = 500;
const HALF = 0.5;

const reachOf = (deviation: number): number => Math.ceil(deviation * REACH);

function gaussianKernel(deviation: number): Float32Array {
  const reach = reachOf(deviation),
    kernel = Float32Array.from({ length: reach + reach + 1 }, (_, index) =>
      Math.exp(-HALF * ((index - reach) / deviation) ** SQUARE),
    ),
    total = kernel.reduce((sum, value) => sum + value, 0);
  return kernel.map((value) => value / total);
}
/** Neighboring values that are averaged down the columns together. */
const COLUMN_LANES = 64;

/** An average of `radius` neighbors on each side and an `edge` share of the ones after them. */
interface Box {
  readonly radius: number;
  readonly edge: number;
  readonly share: number;
}
/**
 * The box average that, applied three times, has exactly the variance of the Gaussian
 * (Gwosdek et al., "Theoretical Foundations of Gaussian Convolution by Extended Box Filtering").
 */
function boxFor(deviation: number): Box {
  const variance = (deviation * deviation) / BOXES,
    radius = Math.floor(HALF * Math.sqrt(BOX_SCALE * variance + 1) - HALF),
    width = radius + radius + 1;
  const edge =
    (width * (radius * (radius + 1) - BOXES * variance)) /
    (BOX_EDGE * (variance - (radius + 1) * (radius + 1)));
  return { radius, edge, share: 1 / (width + edge + edge) };
}
function weighRows(
  from: Float32Array,
  to: Float32Array,
  raster: Raster,
  kernel: Float32Array,
): void {
  const { width, height } = raster,
    reach = (kernel.length - 1) * HALF;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const first = Math.max(0, x - reach),
        last = Math.min(width - 1, x + reach);
      for (let channel = 0; channel < CHANNELS; channel++) {
        const start = y * width * CHANNELS + channel;
        let sum = 0;
        for (let near = first; near <= last; near++)
          sum += (from[start + near * CHANNELS] ?? 0) * (kernel[near - x + reach] ?? 0);
        to[start + x * CHANNELS] = sum;
      }
    }
}
/** Row by row, which reads memory in order, as `averageColumns` does. */
function weighColumns(
  from: Float32Array,
  to: Float32Array,
  raster: Raster,
  kernel: Float32Array,
): void {
  const { width, height } = raster,
    stride = width * CHANNELS,
    reach = (kernel.length - 1) * HALF;
  to.fill(0);
  for (let y = 0; y < height; y++)
    for (let near = Math.max(0, y - reach); near <= Math.min(height - 1, y + reach); near++) {
      const share = kernel[near - y + reach] ?? 0;
      for (let x = 0; x < stride; x++)
        to[y * stride + x] = (to[y * stride + x] ?? 0) + (from[near * stride + x] ?? 0) * share;
    }
}
/** Values side by side that are averaged along the steps, with nothing before and after them. */
interface Strip {
  readonly steps: number;
  readonly lanes: number;
  /** Steps of nothing at both ends. */
  readonly margin: number;
}
function average(from: Float32Array, to: Float32Array, strip: Strip, box: Box): void {
  const { steps, lanes, margin } = strip,
    { radius, edge, share } = box,
    reach = radius * lanes,
    sums = new Float64Array(lanes),
    first = margin * lanes,
    last = first + steps * lanes;
  for (let at = first; at < first + reach; at++) {
    const lane = at % lanes;
    sums[lane] = (sums[lane] ?? 0) + (from[at] ?? 0);
  }
  for (let start = first; start < last; start += lanes)
    for (let lane = 0; lane < lanes; lane++) {
      const at = start + lane,
        sum = (sums[lane] ?? 0) + (from[at + reach] ?? 0),
        ends = (from[at - reach - lanes] ?? 0) + (from[at + reach + lanes] ?? 0);
      to[at] = (sum + ends * edge) * share;
      sums[lane] = sum - (from[at - reach] ?? 0);
    }
}
/** Averages a strip as often as it takes, copied out of the raster so that it stays in the cache. */
function averageStrips(raster: Raster, box: Box, lanes: number, down: boolean): void {
  const { width, height, data } = raster,
    stride = width * CHANNELS,
    [steps, step, ends, next] = down
      ? [height, stride, stride, lanes]
      : [width, CHANNELS, height * stride, stride];
  const margin = box.radius + 1;
  for (let start = 0; start < ends; start += next) {
    const strip = { steps, lanes: Math.min(lanes, stride), margin },
      size = (steps + margin + margin) * strip.lanes;
    const count = down ? Math.min(strip.lanes, stride - start) : strip.lanes;
    let from = new Float32Array(size),
      to = new Float32Array(size);
    for (let index = 0; index < steps; index++) {
      const at = (margin + index) * strip.lanes,
        source = start + index * step;
      for (let lane = 0; lane < count; lane++) from[at + lane] = data[source + lane] ?? 0;
    }
    for (let time = 0; time < BOXES; time++) {
      average(from, to, strip, box);
      [from, to] = [to, from];
    }
    for (let index = 0; index < steps; index++) {
      const at = (margin + index) * strip.lanes,
        target = start + index * step;
      for (let lane = 0; lane < count; lane++) data[target + lane] = from[at + lane] ?? 0;
    }
  }
}
/** Blurs a raster in place; what lies outside it counts as transparent. */
function blurRaster(raster: Raster, deviation: number): Raster {
  if (deviation < EXACT_LIMIT) {
    const kernel = gaussianKernel(deviation),
      { data } = blank(raster.area);
    weighRows(raster.data, data, raster, kernel);
    weighColumns(data, raster.data, raster, kernel);
  } else {
    const box = boxFor(deviation);
    averageStrips(raster, box, CHANNELS, false);
    averageStrips(raster, box, COLUMN_LANES, true);
  }
  return raster;
}

/** The image blurred into `area`, reading as far around it as the blur reaches. */
function blurredArea(source: Picture, deviation: number, area: Area): Raster {
  // The boxes together reach up to three pixels further than the exact kernel.
  const reach = reachOf(deviation) + BOXES,
    wide = intersection(outset(source.extent, reach), outset(area, reach));
  return cropped(blurRaster(source.render(wide), deviation), area);
}
/**
 * A Gaussian blur of premultiplied pixels. From a deviation of 1.25 on it is three box averages
 * in each direction, whose cost does not depend on the radius; they differ from the exact
 * curve by about one part in a hundred at an edge.
 */
export function blurred(source: Picture, radius: number): Picture {
  const deviation = Math.min(radius, LARGEST);
  if (!(deviation > 0) || isEmpty(source.extent)) return source;
  return picture(outset(source.extent, reachOf(deviation)), (area) =>
    blurredArea(source, deviation, area),
  );
}

type Mix = (sharp: number, soft: number) => number;
/** Combines each channel with its blurred value; the edges blur as if the image went on. */
function withBlur(source: Picture, deviation: number, mix: Mix): Picture {
  if (!(deviation > 0) || isEmpty(source.extent)) return source;
  const soft = blurred(clamped(source), deviation);
  return picture(source.extent, (area) => {
    const raster = source.render(area),
      { data } = soft.render(area);
    raster.data.forEach((value, index) => {
      const alpha = raster.data[index | (CHANNELS - 1)] ?? 0;
      raster.data[index] =
        index % CHANNELS === CHANNELS - 1
          ? value
          : Math.min(alpha, Math.max(0, mix(value, data[index] ?? 0)));
    });
    return raster;
  });
}
export const unsharpened = (source: Picture, deviation: number, intensity: number): Picture =>
  withBlur(source, deviation, (sharp, soft) => sharp + (sharp - soft) * intensity);

/** The weights of red, green and blue in the brightness Core Image works with. */
export const Luma = { Red: 0.2125, Green: 0.7154, Blue: 0.0721 } as const;
/** How far around a pixel sharpening looks. */
const SHARPEN_DEVIATION = 1;
/** Raises the difference between the brightness of a pixel and that of its neighbors. */
export function sharpened(source: Picture, sharpness: number): Picture {
  if (isEmpty(source.extent)) return source;
  const soft = blurred(clamped(source), SHARPEN_DEVIATION);
  return picture(source.extent, (area) => {
    const raster = source.render(area),
      { data } = raster,
      around = soft.render(area).data;
    const luma = (pixels: Float32Array, at: number) =>
      Luma.Red * (pixels[at] ?? 0) +
      Luma.Green * (pixels[at + Channel.Green] ?? 0) +
      Luma.Blue * (pixels[at + Channel.Blue] ?? 0);
    for (let at = 0; at < data.length; at += CHANNELS) {
      const change = (luma(data, at) - luma(around, at)) * sharpness,
        alpha = data[at + CHANNELS - 1] ?? 0;
      for (let index = at; index < at + CHANNELS - 1; index++)
        data[index] = Math.min(alpha, Math.max(0, (data[index] ?? 0) + change));
    }
    return raster;
  });
}
