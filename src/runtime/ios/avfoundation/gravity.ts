import { Gravity } from "./constants";

const HALF = 0.5;
export type Box = readonly [x: number, y: number, width: number, height: number];
export type Extent = readonly [width: number, height: number];

/** The rectangle of `bounds` the picture covers for a gravity, as AVPlayerLayer's videoRect. */
export function videoRect(bounds: Box, picture: Extent, gravity: string): Box {
  const [x, y, width, height] = bounds;
  const [pictureWidth, pictureHeight] = picture;
  if (pictureWidth <= 0 || pictureHeight <= 0) return [0, 0, 0, 0];
  if (gravity === Gravity.Resize) return bounds;
  const widthScale = width / pictureWidth;
  const heightScale = height / pictureHeight;
  const scale =
    gravity === Gravity.ResizeAspectFill
      ? Math.max(widthScale, heightScale)
      : Math.min(widthScale, heightScale);
  const shown: Extent = [pictureWidth * scale, pictureHeight * scale];
  return [x + (width - shown[0]) * HALF, y + (height - shown[1]) * HALF, shown[0], shown[1]];
}
