import type { DecodedImage } from "../../../formats/cgbi";
import type { TextureImage } from "../../spritekit/textures/library";
import { CHANNELS, PIXEL_CENTER } from "../image/raster";

/** The pixels of a texture by themselves: cut out of its atlas, upright and with its margins. */
export function textureShot(
  { frame }: Pick<TextureImage, "frame">,
  { width, height, rgba }: DecodedImage,
): DecodedImage {
  const across = Math.max(1, Math.round(Math.hypot(frame.ux * width, frame.vx * height))),
    down = Math.max(1, Math.round(Math.hypot(frame.uy * width, frame.vy * height))),
    result = new Uint8ClampedArray(across * down * CHANNELS);
  for (let row = 0; row < down; row++)
    for (let column = 0; column < across; column++) {
      const x = (column + PIXEL_CENTER) / across,
        y = 1 - (row + PIXEL_CENTER) / down;
      if (x < frame.left || x > frame.right || y < frame.bottom || y > frame.top) continue;
      const u = frame.u0 + x * frame.ux + y * frame.uy,
        v = frame.v0 + x * frame.vx + y * frame.vy;
      const from = (Math.floor(v * height) * width + Math.floor(u * width)) * CHANNELS;
      result.set(rgba.subarray(from, from + CHANNELS), (row * across + column) * CHANNELS);
    }
  return { width: across, height: down, rgba: result };
}
