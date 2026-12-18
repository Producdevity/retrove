import { ALPHA_OFFSET, BYTE_MASK, RGBA_CHANNELS, RGB_CHANNELS } from "./bytes";
import type { Raster } from "./types";

/** EXIF orientation values. */
export const Orientation = {
  Up: 1,
  UpMirrored: 2,
  Down: 3,
  DownMirrored: 4,
  LeftMirrored: 5,
  Right: 6,
  RightMirrored: 7,
  Left: 8,
} as const;
const SWAPS_AXES: ReadonlySet<number> = new Set([
  Orientation.LeftMirrored,
  Orientation.Right,
  Orientation.RightMirrored,
  Orientation.Left,
]);

/** The source pixel that lands on (x, y) of an oriented image. */
function sourcePixel(
  orientation: number,
  x: number,
  y: number,
  width: number,
  height: number,
): readonly [number, number] {
  switch (orientation) {
    case Orientation.UpMirrored:
      return [width - 1 - x, y];
    case Orientation.Down:
      return [width - 1 - x, height - 1 - y];
    case Orientation.DownMirrored:
      return [x, height - 1 - y];
    case Orientation.LeftMirrored:
      return [y, x];
    case Orientation.Right:
      return [y, height - 1 - x];
    case Orientation.RightMirrored:
      return [width - 1 - y, height - 1 - x];
    case Orientation.Left:
      return [width - 1 - y, x];
    default:
      return [x, y];
  }
}
/** The image as an EXIF orientation says it is meant to be shown. */
export function orient(raster: Raster, orientation: number): Raster {
  if (orientation <= Orientation.Up || orientation > Orientation.Left) return raster;
  const swapped = SWAPS_AXES.has(orientation);
  const width = swapped ? raster.height : raster.width,
    height = swapped ? raster.width : raster.height;
  const rgba = new Uint8ClampedArray(width * height * RGBA_CHANNELS);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [sx, sy] = sourcePixel(orientation, x, y, raster.width, raster.height);
      const from = (sy * raster.width + sx) * RGBA_CHANNELS;
      rgba.set(raster.rgba.subarray(from, from + RGBA_CHANNELS), (y * width + x) * RGBA_CHANNELS);
    }
  return { width, height, rgba };
}

/** Box-filtered reduction so the longer side is `maxSide`; smaller images are returned unchanged. */
export function fitWithin(raster: Raster, maxSide: number): Raster {
  const longest = Math.max(raster.width, raster.height);
  if (maxSide < 1 || longest <= maxSide) return raster;
  const scale = maxSide / longest;
  const width = Math.max(1, Math.round(raster.width * scale)),
    height = Math.max(1, Math.round(raster.height * scale));
  const rgba = new Uint8ClampedArray(width * height * RGBA_CHANNELS);
  for (let y = 0; y < height; y++) {
    const top = Math.floor((y * raster.height) / height);
    const bottom = Math.max(top + 1, Math.floor(((y + 1) * raster.height) / height));
    for (let x = 0; x < width; x++) {
      const left = Math.floor((x * raster.width) / width);
      const right = Math.max(left + 1, Math.floor(((x + 1) * raster.width) / width));
      let r = 0,
        g = 0,
        b = 0,
        a = 0,
        count = 0;
      for (let sy = top; sy < bottom; sy++)
        for (let sx = left; sx < right; sx++) {
          const at = (sy * raster.width + sx) * RGBA_CHANNELS;
          const alpha = raster.rgba[at + ALPHA_OFFSET] ?? 0;
          r += (raster.rgba[at] ?? 0) * alpha;
          g += (raster.rgba[at + 1] ?? 0) * alpha;
          b += (raster.rgba[at + RGB_CHANNELS - 1] ?? 0) * alpha;
          a += alpha;
          count++;
        }
      const out = (y * width + x) * RGBA_CHANNELS;
      if (a > 0) {
        rgba[out] = Math.round(r / a);
        rgba[out + 1] = Math.round(g / a);
        rgba[out + RGB_CHANNELS - 1] = Math.round(b / a);
      }
      rgba[out + ALPHA_OFFSET] = Math.min(BYTE_MASK, Math.round(a / count));
    }
  }
  return { width, height, rgba };
}
