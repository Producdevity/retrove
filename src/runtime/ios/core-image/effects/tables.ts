import { isBounded, isEmpty, widthOf } from "../image/area";
import { Channel, CHANNELS, type Picture } from "../image/raster";
import { mix } from "./color";
import { Key, ofImage, type FilterOutputs } from "./inputs";
import { curved, recolored, type Kernel } from "./pointwise";

const CURVE_POINTS = 5;
/** The mean of two slopes is limited to this many times the flatter one. */
const TANGENT_LIMIT = 3;
const HERMITE_SLOPE = 2;
const HALF = 0.5;
const SQUARE = 2;
const CORNERS = 8;
const COLORS = 3;

/**
 * A curve through the points that never turns between them (Fritsch and Carlson), and goes on
 * level outside them.
 */
export function curveThrough(points: readonly (readonly number[])[]): (value: number) => number {
  const sorted = points
      .map(([x = 0, y = 0]) => ({ x, y }))
      .toSorted((first, second) => first.x - second.x),
    slopes = sorted
      .slice(1)
      .map(({ x, y }, index) => (y - (sorted[index]?.y ?? 0)) / (x - (sorted[index]?.x ?? 0) || 1));
  const tangents = sorted.map((_, index) => {
    const before = slopes[index - 1] ?? slopes[index] ?? 0,
      after = slopes[index] ?? before;
    if (before * after <= 0) return 0;
    const limit = TANGENT_LIMIT * Math.min(Math.abs(before), Math.abs(after));
    return Math.sign(before) * Math.min(limit, Math.abs(before + after) * HALF);
  });
  return (value) => {
    const next = sorted.findIndex(({ x }) => x > value),
      to = sorted[next],
      from = sorted[next - 1];
    if (!from) return (next === 0 ? sorted[0] : sorted.at(-1))?.y ?? value;
    if (!to) return from.y;
    const span = to.x - from.x,
      t = (value - from.x) / span,
      rest = 1 - t;
    const start = (1 + HERMITE_SLOPE * t) * rest ** SQUARE,
      end = t ** SQUARE * (1 + HERMITE_SLOPE * rest);
    return (
      from.y * start +
      to.y * end +
      span *
        ((tangents[next - 1] ?? 0) * t * rest ** SQUARE -
          (tangents[next] ?? 0) * t ** SQUARE * rest)
    );
  };
}

/** Each channel looked up in the same channel of a row through the middle of the gradient. */
function mapped(source: Picture, gradient: Picture): Picture | undefined {
  const { extent } = gradient;
  if (isEmpty(extent) || !isBounded(extent)) return undefined;
  const middle = Math.floor((extent.bottom + extent.top) * HALF),
    width = widthOf(extent);
  let row: Float32Array | undefined;
  return recolored(source, (pixels, at) => {
    row ??= gradient.render({ ...extent, bottom: middle, top: middle + 1 }).data;
    for (let channel = 0; channel < Channel.Alpha; channel++) {
      const place = Math.min(1, Math.max(0, pixels[at + channel] ?? 0)) * (width - 1),
        first = Math.floor(place),
        from = first * CHANNELS + channel;
      const next = first + 1 < width ? from + CHANNELS : from;
      pixels[at + channel] = mix(row[from] ?? 0, row[next] ?? 0, place - first);
    }
  });
}

/** A color cube: `size` cubed premultiplied colors, red changing fastest. */
function cubeKernel(cube: Float32Array, size: number): Kernel {
  const result = new Float32Array(CHANNELS),
    low = [0, 0, 0],
    share = [0, 0, 0];
  return (pixels, at) => {
    for (let channel = 0; channel < COLORS; channel++) {
      const place = Math.min(1, Math.max(0, pixels[at + channel] ?? 0)) * (size - 1),
        first = Math.min(Math.floor(place), Math.max(0, size - SQUARE));
      low[channel] = first;
      share[channel] = place - first;
    }
    result.fill(0);
    for (let corner = 0; corner < CORNERS; corner++) {
      let weight = 1,
        from = 0;
      for (let channel = 0, step = 1; channel < COLORS; channel++, step *= size) {
        const high = (corner >> channel) & 1,
          part = share[channel] ?? 0;
        weight *= high ? part : 1 - part;
        from += Math.min(size - 1, (low[channel] ?? 0) + high) * step;
      }
      if (!weight) continue;
      for (let channel = 0; channel < CHANNELS; channel++)
        result[channel] = (result[channel] ?? 0) + (cube[from * CHANNELS + channel] ?? 0) * weight;
    }
    const alpha = result[Channel.Alpha] ?? 0;
    for (let channel = 0; channel < COLORS; channel++)
      pixels[at + channel] = alpha ? (result[channel] ?? 0) / alpha : 0;
    pixels[at + Channel.Alpha] = (pixels[at + Channel.Alpha] ?? 0) * alpha;
  };
}

const colorCube = ofImage((source, inputs) => {
  const size = Math.round(inputs.number("inputCubeDimension")),
    bytes = inputs.bytes("inputCubeData")?.slice();
  if (
    !bytes ||
    size <= 1 ||
    bytes.length < size ** COLORS * CHANNELS * Float32Array.BYTES_PER_ELEMENT
  )
    return undefined;
  return recolored(
    source,
    cubeKernel(new Float32Array(bytes.buffer, 0, size ** COLORS * CHANNELS), size),
  );
});

export const tableOutputs: FilterOutputs = {
  CIToneCurve: ofImage((source, inputs) => {
    const points = Array.from({ length: CURVE_POINTS }, (_, index) =>
      inputs.vector(`inputPoint${index}`),
    );
    return recolored(source, curved(curveThrough(points)));
  }),
  CIColorMap: ofImage((source, inputs) => {
    const gradient = inputs.image(Key.Gradient);
    return gradient && mapped(source, gradient);
  }),
  CIColorCube: colorCube,
  CIColorCubeWithColorSpace: colorCube,
};
