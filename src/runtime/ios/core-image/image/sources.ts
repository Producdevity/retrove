import { areaOf, EVERYWHERE, heightOf, intersection, NOWHERE, widthOf, type Area } from "./area";
import {
  blank,
  Channel,
  CHANNELS,
  picture,
  premultiplied,
  type Color,
  type Picture,
  type Raster,
} from "./raster";

const BYTE_MAXIMUM = 255;

export const NOTHING: Picture = { extent: NOWHERE, render: blank };

/** One color without end. */
export function solid(color: Color): Picture {
  const pixel = premultiplied(color);
  return {
    extent: EVERYWHERE,
    render(area) {
      const raster = blank(area);
      for (let at = 0; at < raster.data.length; at += CHANNELS) raster.data.set(pixel, at);
      return raster;
    },
  };
}
export interface Pixels {
  readonly width: number;
  readonly height: number;
  /** Bytes with straight alpha unless they are premultiplied, the top row first. */
  readonly rgba: ArrayLike<number>;
}
/** An image file's or CGImage's pixels, with the lower left corner at 0,0. */
export const pixelPicture = ({ width, height, rgba }: Pixels, multiplied = false): Picture =>
  picture(areaOf(0, 0, width, height), (area) => {
    const raster = blank(area),
      { data } = raster;
    let at = 0;
    for (let y = area.bottom; y < area.top; y++) {
      let from = ((height - 1 - y) * width + area.left) * CHANNELS;
      for (let x = area.left; x < area.right; x++, at += CHANNELS, from += CHANNELS) {
        const alpha = (rgba[from + Channel.Alpha] ?? 0) / BYTE_MAXIMUM,
          scale = (multiplied ? 1 : alpha) / BYTE_MAXIMUM;
        data[at] = (rgba[from] ?? 0) * scale;
        data[at + Channel.Green] = (rgba[from + Channel.Green] ?? 0) * scale;
        data[at + Channel.Blue] = (rgba[from + Channel.Blue] ?? 0) * scale;
        data[at + Channel.Alpha] = alpha;
      }
    }
    return raster;
  });
export const cropPicture = (source: Picture, area: Area): Picture =>
  picture(intersection(source.extent, area), (visible) => source.render(visible));

/** Bytes with straight alpha and the top row first, as CGImage and canvases take them. */
export function straightBytes({ area, width, data }: Raster): Uint8ClampedArray<ArrayBuffer> {
  const height = heightOf(area),
    bytes = new Uint8ClampedArray(widthOf(area) * height * CHANNELS);
  for (let y = 0; y < height; y++) {
    let from = (height - 1 - y) * width * CHANNELS,
      to = y * width * CHANNELS;
    for (let x = 0; x < width; x++, from += CHANNELS, to += CHANNELS) {
      const alpha = data[from + Channel.Alpha] ?? 0;
      if (alpha <= 0) continue;
      const scale = BYTE_MAXIMUM / alpha;
      bytes[to] = (data[from] ?? 0) * scale;
      bytes[to + Channel.Green] = (data[from + Channel.Green] ?? 0) * scale;
      bytes[to + Channel.Blue] = (data[from + Channel.Blue] ?? 0) * scale;
      bytes[to + Channel.Alpha] = alpha * BYTE_MAXIMUM;
    }
  }
  return bytes;
}
