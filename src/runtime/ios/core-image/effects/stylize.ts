import { heightOf, isBounded, isEmpty, touched, widthOf, type Area } from "../image/area";
import { blank, Channel, CHANNELS, picture, PIXEL_CENTER, type Picture } from "../image/raster";
import { resized } from "../image/resizing";
import {
  clamped,
  projected,
  straightened,
  tiled,
  transformed,
  type Corner,
} from "../image/sampling";
import { cropPicture } from "../image/sources";
import { blurred, sharpened, unsharpened } from "./blur";
import { Key, ofImage, type FilterInputs, type FilterOutputs } from "./inputs";

/** Cells of `size` pixels with a corner at `origin`. */
interface Cells {
  readonly origin: Corner;
  readonly size: number;
}
/** The pixels of the cells that `area` touches. */
function cellArea({ origin: [x, y], size }: Cells, area: Area): Area {
  const low = (value: number, from: number) => Math.floor((value - from) / size) * size + from,
    high = (value: number, from: number) => Math.ceil((value - from) / size) * size + from;
  const left = low(area.left, x),
    bottom = low(area.bottom, y);
  return isBounded(area)
    ? touched([left, bottom, high(area.right, x) - left, high(area.top, y) - bottom])
    : area;
}
/** The cell each pixel of a range is in, counted from the first one. */
function cellIndexes(start: number, count: number, origin: number, size: number): number[] {
  const cell = (at: number) => Math.floor((at + PIXEL_CENTER - origin) / size),
    first = cell(start);
  return Array.from({ length: count }, (_, index) => cell(start + index) - first);
}
/** Fills square cells with the average of their pixels. */
function pixellated(source: Picture, cells: Cells): Picture {
  const [x, y] = cells.origin;
  if (cells.size <= 1 || isEmpty(source.extent)) return source;
  return picture(cellArea(cells, source.extent), (area) => {
    const wide = cellArea(cells, area),
      { data } = source.render(wide),
      columns = cellIndexes(wide.left, widthOf(wide), x, cells.size),
      lines = cellIndexes(wide.bottom, heightOf(wide), y, cells.size);
    const across = (columns.at(-1) ?? 0) + 1,
      sums = new Float64Array(across * ((lines.at(-1) ?? 0) + 1) * CHANNELS),
      counts = new Uint32Array(sums.length / CHANNELS);
    const visit = (apply: (cell: number, at: number) => void) =>
      lines.forEach((line, row) =>
        columns.forEach((column, index) =>
          apply(line * across + column, (row * columns.length + index) * CHANNELS),
        ),
      );
    visit((cell, at) => {
      counts[cell] = (counts[cell] ?? 0) + 1;
      for (let channel = 0; channel < CHANNELS; channel++) {
        const sum = cell * CHANNELS + channel;
        sums[sum] = (sums[sum] ?? 0) + (data[at + channel] ?? 0);
      }
    });
    const result = blank(wide);
    visit((cell, at) => {
      for (let channel = 0; channel < CHANNELS; channel++)
        result.data[at + channel] = (sums[cell * CHANNELS + channel] ?? 0) / (counts[cell] ?? 1);
    });
    return result;
  });
}

const SQUARE = 2;
const MINIMUM_RADIUS = 0.01;
/** Darkens towards the corners, by the square of the distance; a negative intensity brightens. */
function vignetted(source: Picture, radius: number, intensity: number): Picture {
  const { extent } = source;
  if (!intensity || isEmpty(extent) || !isBounded(extent)) return source;
  const x = (extent.left + extent.right) * PIXEL_CENTER,
    y = (extent.bottom + extent.top) * PIXEL_CENTER,
    corner = Math.hypot(widthOf(extent), heightOf(extent)) * PIXEL_CENTER,
    reach = (corner * Math.max(MINIMUM_RADIUS, radius)) ** SQUARE;
  return picture(extent, (area) => {
    const raster = source.render(area),
      { data, width } = raster;
    for (let at = 0; at < data.length; at += CHANNELS) {
      const index = at / CHANNELS,
        across = area.left + (index % width) + PIXEL_CENTER - x,
        up = area.bottom + Math.floor(index / width) + PIXEL_CENTER - y;
      const share = Math.min(1, (across * across + up * up) / reach),
        light = Math.max(0, 1 - intensity * share),
        alpha = data[at + Channel.Alpha] ?? 0;
      for (let channel = at; channel < at + Channel.Alpha; channel++)
        data[channel] = Math.min(alpha, (data[channel] ?? 0) * light);
    }
    return raster;
  });
}

const pointOf = (inputs: FilterInputs, key: string): Corner => {
  const [x = 0, y = 0] = inputs.vector(key);
  return [x, y];
};
export const imageOutputs: FilterOutputs = {
  CIGaussianBlur: ofImage((source, inputs) => blurred(source, inputs.number(Key.Radius))),
  CIUnsharpMask: ofImage((source, inputs) =>
    unsharpened(source, inputs.number(Key.Radius), inputs.number(Key.Intensity)),
  ),
  CISharpenLuminance: ofImage((source, inputs) => sharpened(source, inputs.number(Key.Sharpness))),
  CIPixellate: ofImage((source, inputs) =>
    pixellated(source, { origin: pointOf(inputs, Key.Center), size: inputs.number(Key.Scale) }),
  ),
  CIVignette: ofImage((source, inputs) =>
    vignetted(source, inputs.number(Key.Radius), inputs.number(Key.Intensity)),
  ),
  CICrop: ofImage((source, inputs) => {
    const [x = 0, y = 0, width = 0, height = 0] = inputs.vector("inputRectangle");
    return cropPicture(source, touched([x, y, width, height]));
  }),
  CIAffineTransform: ofImage((source, inputs) =>
    transformed(source, inputs.transform(Key.Transform)),
  ),
  CIAffineClamp: ofImage((source, inputs) => clamped(source, inputs.transform(Key.Transform))),
  CIAffineTile: ofImage((source, inputs) => tiled(source, inputs.transform(Key.Transform))),
  CIStraightenFilter: ofImage((source, inputs) => straightened(source, inputs.number(Key.Angle))),
  CILanczosScaleTransform: ofImage((source, inputs) => {
    const scale = inputs.number(Key.Scale);
    return resized(source, scale * inputs.number(Key.AspectRatio), scale);
  }),
  CIPerspectiveTransform: ofImage((source, inputs) =>
    projected(source, {
      topLeft: pointOf(inputs, "inputTopLeft"),
      topRight: pointOf(inputs, "inputTopRight"),
      bottomRight: pointOf(inputs, "inputBottomRight"),
      bottomLeft: pointOf(inputs, "inputBottomLeft"),
    }),
  ),
};
