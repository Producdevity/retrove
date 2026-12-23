import { ANY_ALPHA, FIRST_ALPHA, PREMULTIPLIED } from "./image-alpha";
import { ImageComponents } from "./image-metadata";
import type { ImageObject, ImageSource, SpaceObject } from "./quartz-types";

const BYTE_BITS = 8;
const PAIR = 2;
const MAXIMUM = 255;
/** How many different samples are remembered before the memory starts over. */
const REMEMBERED = 4096;

/** One sample of a row of samples that are 1, 2, 4 or 8 bits wide. */
function sampleAt(input: Uint8Array, row: number, index: number, bits: number): number {
  const at = index * bits,
    byte = input[row + Math.floor(at / BYTE_BITS)] ?? 0;
  return (byte >>> (BYTE_BITS - bits - (at % BYTE_BITS))) & ((1 << bits) - 1);
}

/** The pixels of an image whose samples have to go through its color space. */
export function convertedPixels(
  image: ImageObject,
  { components, decode, little }: ImageSource,
  space: SpaceObject,
  input: Uint8Array,
): Uint8ClampedArray {
  const { width, height, stride, alpha, bitsPerComponent: bits } = image,
    rgba = new Uint8ClampedArray(width * height * ImageComponents.RGBA),
    most = (1 << bits) - 1,
    channels = Math.max(1, Math.round((image.bytes * BYTE_BITS) / bits)),
    hasAlpha = ANY_ALPHA.includes(alpha),
    first = Number(FIRST_ALPHA.includes(alpha)),
    premultiplied = PREMULTIPLIED.includes(alpha);
  const limits =
    decode ??
    (space.model === "indexed"
      ? [0, most]
      : (space.ranges ?? Array.from({ length: components * PAIR }, (_, index) => index % PAIR)));
  const color = (samples: readonly number[], opacity: number) => {
    const values = samples.map((sample, index) => {
      const low = limits[index * PAIR] ?? 0,
        high = limits[index * PAIR + 1] ?? 1,
        share = premultiplied && opacity ? Math.min(1, sample / opacity) : sample / most;
      return low + share * (high - low);
    });
    if (space.toRgba) return space.toRgba([...values, 1]);
    const [red = 0, green = red, blue = red] = values;
    return [red, green, blue];
  };
  const known = new Map<number, readonly number[]>();
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const pixel = Array.from({ length: channels }, (_, channel) =>
        sampleAt(input, y * stride, x * channels + channel, bits),
      );
      if (little) pixel.reverse();
      const key = pixel.reduce((sum, sample) => sum * (most + 1) + sample, 0),
        opacity = hasAlpha ? (pixel[first ? 0 : channels - 1] ?? 0) : MAXIMUM;
      let shown = known.get(key);
      if (!shown) {
        if (known.size >= REMEMBERED) known.clear();
        shown = color(pixel.slice(first, first + components), opacity);
        known.set(key, shown);
      }
      const [red = 0, green = 0, blue = 0] = shown;
      rgba.set(
        [red * MAXIMUM, green * MAXIMUM, blue * MAXIMUM, opacity],
        (y * width + x) * ImageComponents.RGBA,
      );
    }
  return rgba;
}
