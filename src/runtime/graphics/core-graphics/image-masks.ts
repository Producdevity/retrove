import { createRaster, type RasterImage } from "./bitmap-context";
import { ImageComponents } from "./image-metadata";
import type { DecodedImage } from "./quartz-images";

const COLOR_MAXIMUM = 255;
const ALPHA = 3;
const GREEN = 1;
const BLUE = 2;
const RANGE_STRIDE = 2;
const RGB_CHANNELS = 3;
const BYTE_SHIFT = 3;
const BIT_INDEX = 7;
const SINGLE_BIT = 1;

/** How much of the image a mask lets through at each pixel, from 0 to 1. */
export function coverage(mask: DecodedImage, offset: number): number {
  const alpha = mask.rgba[offset + ALPHA] ?? COLOR_MAXIMUM;
  if (mask.isMask) return alpha / COLOR_MAXIMUM;
  return 1 - (mask.rgba[offset] ?? 0) / COLOR_MAXIMUM;
}

/**
 * CGImageCreateWithMask: black (or a painted mask sample) shows the image, white hides it. The mask
 * is resampled to the image's size with nearest-neighbour lookup.
 */
export function maskedPixels(image: DecodedImage, mask: DecodedImage): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(image.rgba);
  for (let y = 0; y < image.height; y++) {
    const maskRow = Math.min(mask.height - 1, Math.floor((y * mask.height) / image.height));
    for (let x = 0; x < image.width; x++) {
      const maskColumn = Math.min(mask.width - 1, Math.floor((x * mask.width) / image.width));
      const shown = coverage(mask, (maskRow * mask.width + maskColumn) * ImageComponents.RGBA);
      const at = (y * image.width + x) * ImageComponents.RGBA + ALPHA;
      rgba[at] = (rgba[at] ?? 0) * shown;
    }
  }
  return rgba;
}

/** Makes pixels transparent whose samples all fall inside the [min, max] ranges. */
export function colorKeyedPixels(
  image: DecodedImage,
  ranges: readonly number[],
  components: number,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(image.rgba);
  for (let at = 0; at < rgba.length; at += ImageComponents.RGBA) {
    const masked = Array.from({ length: components }, (_, index) => {
      const sample = rgba[at + (components === 1 ? 0 : index)] ?? 0;
      return (
        sample >= (ranges[index * RANGE_STRIDE] ?? 1) &&
        sample <= (ranges[index * RANGE_STRIDE + 1] ?? 0)
      );
    }).every(Boolean);
    if (masked) rgba[at + ALPHA] = 0;
  }
  return rgba;
}

/** Unpacks 1- or 8-bit mask samples into black pixels whose alpha is the paint amount. */
export function maskSamples(
  input: Uint8Array,
  width: number,
  height: number,
  bitsPerComponent: number,
  stride: number,
  inverted: boolean,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * ImageComponents.RGBA);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const sample =
        bitsPerComponent === 1
          ? (((input[y * stride + (x >> BYTE_SHIFT)] ?? 0) >> (BIT_INDEX - (x & BIT_INDEX))) &
              SINGLE_BIT) *
            COLOR_MAXIMUM
          : (input[y * stride + x] ?? 0);
      const paint = inverted ? sample : COLOR_MAXIMUM - sample;
      rgba[(y * width + x) * ImageComponents.RGBA + RGB_CHANNELS] = paint;
    }
  return rgba;
}

/** An image mask painted with the context's fill color, as Quartz draws one. */
export function tintedMask(fill: unknown, mask: RasterImage): RasterImage {
  const probe = createRaster(1, 1);
  probe.fillStyle = typeof fill === "string" ? fill : "#000";
  probe.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0, alpha = COLOR_MAXIMUM] = probe.getImageData(0, 0, 1, 1).data;
  const rgba = new Uint8ClampedArray(mask.rgba);
  for (let at = 0; at < rgba.length; at += ImageComponents.RGBA) {
    rgba[at] = red;
    rgba[at + GREEN] = green;
    rgba[at + BLUE] = blue;
    rgba[at + ALPHA] = ((rgba[at + ALPHA] ?? 0) * alpha) / COLOR_MAXIMUM;
  }
  return { width: mask.width, height: mask.height, rgba };
}
