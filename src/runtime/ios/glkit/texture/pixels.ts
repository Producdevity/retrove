const CHANNELS = 4;
const OPAQUE = 255;
const ALPHA = 3;
const MAX_ALPHA = 255;

/** Pixel rows in reverse order. */
export function flipRows(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const stride = width * CHANNELS;
  const flipped = new Uint8Array(rgba.length);
  for (let row = 0; row < height; row++)
    flipped.set(rgba.subarray(row * stride, (row + 1) * stride), (height - 1 - row) * stride);
  return flipped;
}
export function hasTransparency(rgba: Uint8Array): boolean {
  for (let index = ALPHA; index < rgba.length; index += CHANNELS)
    if (rgba[index] !== OPAQUE) return true;
  return false;
}
/** RGB multiplied by alpha, rounded to the nearest value. */
export function premultiply(rgba: Uint8Array): Uint8Array {
  const result = new Uint8Array(rgba);
  for (let index = 0; index < result.length; index += CHANNELS) {
    const alpha = rgba[index + ALPHA] ?? 0;
    for (let channel = 0; channel < ALPHA; channel++)
      result[index + channel] = Math.round(((rgba[index + channel] ?? 0) * alpha) / MAX_ALPHA);
  }
  return result;
}
/** One byte per pixel: the red channel of an image whose channels are equal. */
export function grayscalePixels(rgba: Uint8Array): Uint8Array {
  const gray = new Uint8Array(rgba.length / CHANNELS);
  for (let index = 0; index < gray.length; index++) gray[index] = rgba[index * CHANNELS] ?? 0;
  return gray;
}
export const isPowerOfTwo = (value: number): boolean => value > 0 && (value & (value - 1)) === 0;
/** Levels from a width x height image down to 1 x 1. */
export function mipmapLevels(width: number, height: number): number {
  return Math.floor(Math.log2(Math.max(width, height))) + 1;
}
/** The rows of an image strip cut into equal square faces. */
export function stripFaces(
  rgba: Uint8Array,
  width: number,
  height: number,
  faces: number,
): Uint8Array[] | undefined {
  if (height === width * faces)
    return Array.from({ length: faces }, (_, face) =>
      rgba.subarray(face * width * width * CHANNELS, (face + 1) * width * width * CHANNELS),
    );
  if (width !== height * faces) return undefined;
  return Array.from({ length: faces }, (_, face) => {
    const side = new Uint8Array(height * height * CHANNELS);
    for (let row = 0; row < height; row++) {
      const start = (row * width + face * height) * CHANNELS;
      side.set(rgba.subarray(start, start + height * CHANNELS), row * height * CHANNELS);
    }
    return side;
  });
}
