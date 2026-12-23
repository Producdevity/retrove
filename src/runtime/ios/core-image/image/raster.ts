import { heightOf, intersection, isEmpty, sameArea, widthOf, type Area } from "./area";

/** The channels of a pixel. */
export const CHANNELS = 4;
export const Channel = { Red: 0, Green: 1, Blue: 2, Alpha: 3 } as const;
/** The distance from the edge of a pixel to its center. */
export const PIXEL_CENTER = 0.5;

/** Rendered pixels, premultiplied by alpha, with the bottom row first. */
export interface Raster {
  readonly area: Area;
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}
/** An image that is computed when it is drawn. */
export interface Picture {
  readonly extent: Area;
  /** The pixels of a bounded area, transparent outside the extent. */
  render(area: Area): Raster;
}

export function blank(area: Area): Raster {
  const width = widthOf(area),
    height = heightOf(area);
  return { area, width, height, data: new Float32Array(width * height * CHANNELS) };
}
/** The same pixels in another area, with nothing where the raster has none. */
export function cropped(raster: Raster, area: Area): Raster {
  if (sameArea(raster.area, area)) return raster;
  const result = blank(area),
    shared = intersection(raster.area, area),
    bytes = widthOf(shared) * CHANNELS;
  for (let y = shared.bottom; y < shared.top; y++) {
    const from =
      ((y - raster.area.bottom) * raster.width + shared.left - raster.area.left) * CHANNELS;
    const to = ((y - area.bottom) * result.width + shared.left - area.left) * CHANNELS;
    result.data.set(raster.data.subarray(from, from + bytes), to);
  }
  return result;
}
/** A picture whose `render` only has to answer for areas inside the extent. */
export const picture = (extent: Area, render: Picture["render"]): Picture => ({
  extent,
  render(area) {
    const visible = intersection(extent, area);
    return isEmpty(visible) ? blank(area) : cropped(render(visible), area);
  },
});

/** Writes a premultiplied pixel at `at` for the point in the middle of it. */
export type PointPaint = (x: number, y: number, out: Float32Array, at: number) => void;
/** A picture computed point by point. */
export const painted = (extent: Area, paint: PointPaint): Picture =>
  picture(extent, (area) => {
    const raster = blank(area);
    let at = 0;
    for (let y = area.bottom; y < area.top; y++)
      for (let x = area.left; x < area.right; x++, at += CHANNELS)
        paint(x + PIXEL_CENTER, y + PIXEL_CENTER, raster.data, at);
    return raster;
  });
/** Red, green, blue and alpha from 0 to 1, not premultiplied. */
export type Color = readonly [number, number, number, number];
export function premultiplied([red, green, blue, alpha]: Color): Color {
  return [red * alpha, green * alpha, blue * alpha, alpha];
}
