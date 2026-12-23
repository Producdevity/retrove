import { intersection, isEmpty, outset, transformedArea, type Area } from "./area";
import { blank, CHANNELS, picture, PIXEL_CENTER, type Picture, type Raster } from "./raster";
import { NOTHING } from "./sources";

const LOBES = 3;
function lanczos(distance: number): number {
  if (!distance) return 1;
  if (Math.abs(distance) >= LOBES) return 0;
  const angle = Math.PI * distance;
  return (LOBES * Math.sin(angle) * Math.sin(angle / LOBES)) / (angle * angle);
}
/** The source pixels one result pixel is made of. */
interface Share {
  readonly first: number;
  readonly weights: Float32Array;
}
/** The shares of `count` result pixels from `start`, for one direction. */
function sharesOf(start: number, count: number, scale: number): Share[] {
  const spread = Math.max(1, 1 / scale),
    reach = LOBES * spread;
  return Array.from({ length: count }, (_, index) => {
    const middle = (start + index + PIXEL_CENTER) / scale,
      first = Math.ceil(middle - reach - PIXEL_CENTER),
      last = Math.floor(middle + reach - PIXEL_CENTER);
    const weights = Float32Array.from({ length: last - first + 1 }, (_value, near) =>
        lanczos((first + near + PIXEL_CENTER - middle) / spread),
      ),
      total = weights.reduce((sum, weight) => sum + weight, 0);
    return { first, weights: weights.map((weight) => weight / total) };
  });
}
const within = (index: number, size: number) => Math.min(size - 1, Math.max(0, index));

function resizeRows(source: Raster, shares: readonly Share[]): Float32Array {
  const width = shares.length,
    data = new Float32Array(width * source.height * CHANNELS);
  for (let y = 0; y < source.height; y++) {
    const line = y * source.width * CHANNELS;
    shares.forEach(({ first, weights }, x) => {
      const to = (y * width + x) * CHANNELS;
      weights.forEach((weight, near) => {
        const from = line + within(first + near - source.area.left, source.width) * CHANNELS;
        for (let channel = 0; channel < CHANNELS; channel++)
          data[to + channel] =
            (data[to + channel] ?? 0) + (source.data[from + channel] ?? 0) * weight;
      });
    });
  }
  return data;
}
function resizeColumns(
  rows: Float32Array,
  source: Raster,
  shares: readonly Share[],
  area: Area,
): Raster {
  const result = blank(area),
    stride = result.width * CHANNELS;
  shares.forEach(({ first, weights }, y) =>
    weights.forEach((weight, near) => {
      const from = within(first + near - source.area.bottom, source.height) * stride;
      for (let x = 0; x < stride; x++)
        result.data[y * stride + x] =
          (result.data[y * stride + x] ?? 0) + (rows[from + x] ?? 0) * weight;
    }),
  );
  return result;
}
/** Resizes with a Lanczos filter of three lobes, whose overshoot is cut off. */
export function resized(source: Picture, across: number, up: number): Picture {
  if (!(across > 0 && up > 0) || isEmpty(source.extent)) return NOTHING;
  return picture(transformedArea(source.extent, [across, 0, 0, up, 0, 0]), (area) => {
    const margin = (scale: number) => Math.ceil(LOBES * Math.max(1, 1 / scale)) + 1;
    const wide = outset(
      transformedArea(area, [1 / across, 0, 0, 1 / up, 0, 0]),
      margin(across),
      margin(up),
    );
    const pixels = source.render(intersection(wide, source.extent)),
      columns = sharesOf(area.left, area.right - area.left, across),
      lines = sharesOf(area.bottom, area.top - area.bottom, up);
    const result = resizeColumns(resizeRows(pixels, columns), pixels, lines, area),
      { data } = result;
    data.forEach((value, index) => {
      const alpha = Math.min(1, data[index | (CHANNELS - 1)] ?? 0);
      data[index] = Math.min(alpha, Math.max(0, value));
    });
    return result;
  });
}
