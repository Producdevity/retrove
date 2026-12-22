import type { Box } from "../nodes/node-state";

/**
 * How a texture's image sits in its pixels. Positions in the image run from 0 to 1 with the origin
 * at the bottom left; `u` and `v` run from 0 to 1 over the pixels, whose first row is the top one.
 */
export interface TextureFrame {
  /** The part of the image that has pixels; packing an atlas trims clear edges away. */
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
  readonly top: number;
  /** u = u0 + x * ux + y * uy, and v likewise. */
  readonly u0: number;
  readonly ux: number;
  readonly uy: number;
  readonly v0: number;
  readonly vx: number;
  readonly vy: number;
}
export const WHOLE_FRAME: TextureFrame = {
  left: 0,
  bottom: 0,
  right: 1,
  top: 1,
  u0: 0,
  ux: 1,
  uy: 0,
  v0: 1,
  vx: 0,
  vy: -1,
};

/** Where an atlas sheet holds one image, in pixels from the top left. */
export interface PackedImage {
  /** The size before trimming. */
  readonly width: number;
  readonly height: number;
  /** Where the trimmed part starts in the image. */
  readonly offsetX: number;
  readonly offsetY: number;
  /** The trimmed part in the sheet; its size is the size before any rotation. */
  readonly x: number;
  readonly y: number;
  readonly trimmedWidth: number;
  readonly trimmedHeight: number;
  /** Turned a quarter clockwise in the sheet. */
  readonly rotated: boolean;
}
export function packedFrame(
  image: PackedImage,
  sheetWidth: number,
  sheetHeight: number,
): TextureFrame {
  const { width, height, offsetX, offsetY, x, y, trimmedWidth, trimmedHeight } = image;
  const bounds = {
    left: offsetX / width,
    right: (offsetX + trimmedWidth) / width,
    bottom: 1 - (offsetY + trimmedHeight) / height,
    top: 1 - offsetY / height,
  };
  return image.rotated
    ? {
        ...bounds,
        u0: (x + trimmedHeight + offsetY - height) / sheetWidth,
        ux: 0,
        uy: height / sheetWidth,
        v0: (y - offsetX) / sheetHeight,
        vx: width / sheetHeight,
        vy: 0,
      }
    : {
        ...bounds,
        u0: (x - offsetX) / sheetWidth,
        ux: width / sheetWidth,
        uy: 0,
        v0: (y - offsetY + height) / sheetHeight,
        vx: 0,
        vy: -height / sheetHeight,
      };
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));
/** The frame of the part of an image inside `rect`, in the image's unit coordinates. */
export function subframe(frame: TextureFrame, [x, y, width, height]: Readonly<Box>): TextureFrame {
  return {
    left: clamp((frame.left - x) / width),
    right: clamp((frame.right - x) / width),
    bottom: clamp((frame.bottom - y) / height),
    top: clamp((frame.top - y) / height),
    u0: frame.u0 + x * frame.ux + y * frame.uy,
    ux: frame.ux * width,
    uy: frame.uy * height,
    v0: frame.v0 + x * frame.vx + y * frame.vy,
    vx: frame.vx * width,
    vy: frame.vy * height,
  };
}
