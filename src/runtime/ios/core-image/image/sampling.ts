import {
  applyToPoint,
  concat,
  invert,
  type AffineTransform,
} from "../../../graphics/core-graphics/affine";
import {
  EVERYWHERE,
  heightOf,
  intersection,
  isBounded,
  isEmpty,
  outset,
  transformedArea,
  widthOf,
  type Area,
} from "./area";
import {
  blank,
  CHANNELS,
  painted,
  picture,
  PIXEL_CENTER,
  type Picture,
  type Raster,
} from "./raster";
import { NOTHING } from "./sources";

const TOLERANCE = 1e-5;
/** Where a row or column outside the raster is read from, or -1 for nowhere. */
type Edge = (index: number, size: number) => number;
const transparentEdge: Edge = (index, size) => (index < size ? index : -1);
const nearestEdge: Edge = (index, size) => Math.min(size - 1, Math.max(0, index));
const wrappedEdge: Edge = (index, size) => ((index % size) + size) % size;

/** Mixes the four pixels around a point into `out`. */
export function sampleInto(
  { area, width, height, data }: Raster,
  x: number,
  y: number,
  edge: Edge,
  out: Float32Array,
  at: number,
): void {
  const across = x - PIXEL_CENTER - area.left,
    up = y - PIXEL_CENTER - area.bottom,
    column = Math.floor(across + TOLERANCE),
    row = Math.floor(up + TOLERANCE),
    right = Math.max(0, across - column),
    above = Math.max(0, up - row);
  for (let j = 0; j <= 1; j++) {
    const share = j ? above : 1 - above,
      line = share > TOLERANCE ? edge(row + j, height) : -1;
    if (line < 0) continue;
    for (let i = 0; i <= 1; i++) {
      const weight = share * (i ? right : 1 - right),
        place = weight > TOLERANCE ? edge(column + i, width) : -1;
      if (place < 0) continue;
      const from = (line * width + place) * CHANNELS;
      for (let channel = 0; channel < CHANNELS; channel++)
        out[at + channel] = (out[at + channel] ?? 0) + (data[from + channel] ?? 0) * weight;
    }
  }
}

/** Whole pixels a transform moves by when it does nothing else. */
function shiftOf(transform: AffineTransform): readonly [number, number] | undefined {
  const [a, b, c, d, tx, ty] = transform;
  const whole = [tx, ty].every((value) => Math.abs(value - Math.round(value)) < TOLERANCE);
  const plain = [a - 1, b, c, d - 1].every((value) => Math.abs(value) < TOLERANCE);
  return plain && whole ? [Math.round(tx), Math.round(ty)] : undefined;
}
const moved = ({ left, bottom, right, top }: Area, x: number, y: number): Area => ({
  left: left + x,
  bottom: bottom + y,
  right: right + x,
  top: top + y,
});
const singular = ([a, b, c, d]: AffineTransform): boolean => {
  const determinant = a * d - b * c;
  return !determinant || !Number.isFinite(determinant);
};
function sampledArea(source: Raster, inverse: AffineTransform, area: Area, edge: Edge): Raster {
  const result = blank(area);
  let at = 0;
  for (let y = area.bottom; y < area.top; y++)
    for (let x = area.left; x < area.right; x++, at += CHANNELS) {
      const [u, v] = applyToPoint(inverse, x + PIXEL_CENTER, y + PIXEL_CENTER);
      sampleInto(source, u, v, edge, result.data, at);
    }
  return result;
}

export function transformed(source: Picture, transform: AffineTransform): Picture {
  if (singular(transform) || isEmpty(source.extent)) return NOTHING;
  const shift = shiftOf(transform);
  if (shift) {
    const [x, y] = shift;
    if (!x && !y) return source;
    return {
      extent: moved(source.extent, x, y),
      render: (area) => ({ ...source.render(moved(area, -x, -y)), area }),
    };
  }
  const inverse = invert(transform);
  return picture(transformedArea(source.extent, transform), (area) => {
    const needed = intersection(outset(transformedArea(area, inverse), 1), source.extent);
    if (isEmpty(needed)) return blank(area);
    return sampledArea(source.render(needed), inverse, area, transparentEdge);
  });
}

/** The part of the extent that decides `area`, at least the pixels nearest to it. */
function nearestArea(area: Area, extent: Area): Area {
  const low = (value: number, from: number, to: number) => Math.min(Math.max(value, from), to - 1),
    high = (value: number, from: number, to: number) => Math.max(Math.min(value, to), from + 1);
  return {
    left: low(area.left, extent.left, extent.right),
    bottom: low(area.bottom, extent.bottom, extent.top),
    right: high(area.right, extent.left, extent.right),
    top: high(area.top, extent.bottom, extent.top),
  };
}
/** Copies the raster into a wider area, going on with its outermost pixels. */
function extended(source: Raster, area: Area): Raster {
  const result = blank(area),
    { data } = result,
    stride = source.width * CHANNELS,
    end = result.width * CHANNELS;
  // The source is part of the area, or one pixel next to it.
  const start = Math.min(end, Math.max(0, (source.area.left - area.left) * CHANNELS)),
    stop = Math.max(start, Math.min(end, (source.area.right - area.left) * CHANNELS));
  for (let y = 0; y < result.height; y++) {
    const from = nearestEdge(y + area.bottom - source.area.bottom, source.height) * stride,
      to = y * end;
    data.set(source.data.subarray(from, from + stop - start), to + start);
    for (let at = 0; at < start; at++) data[to + at] = source.data[from + (at % CHANNELS)] ?? 0;
    for (let at = stop; at < end; at++)
      data[to + at] = source.data[from + stride - CHANNELS + (at % CHANNELS)] ?? 0;
  }
  return result;
}
/** The transformed image, with its edge pixels going on without end. */
export function clamped(source: Picture, transform: AffineTransform = [1, 0, 0, 1, 0, 0]): Picture {
  if (singular(transform) || isEmpty(source.extent)) return NOTHING;
  const shift = shiftOf(transform);
  if (shift) {
    const still = transformed(source, transform);
    return {
      extent: EVERYWHERE,
      render: (area) => extended(still.render(nearestArea(area, still.extent)), area),
    };
  }
  const inverse = invert(transform);
  return {
    extent: EVERYWHERE,
    render(area) {
      const needed = nearestArea(outset(transformedArea(area, inverse), 1), source.extent);
      return sampledArea(source.render(needed), inverse, area, nearestEdge);
    },
  };
}
/** The transformed image, repeated in both directions without end. */
export function tiled(source: Picture, transform: AffineTransform): Picture {
  if (singular(transform) || isEmpty(source.extent)) return NOTHING;
  if (!isBounded(source.extent)) return transformed(source, transform);
  const inverse = invert(transform);
  return {
    extent: EVERYWHERE,
    render: (area) => sampledArea(source.render(source.extent), inverse, area, wrappedEdge),
  };
}
/** Turns the image counterclockwise around its middle and enlarges it to still fill its extent. */
export function straightened(source: Picture, angle: number): Picture {
  const { extent } = source;
  if (isEmpty(extent) || !isBounded(extent)) return source;
  const width = widthOf(extent),
    height = heightOf(extent),
    x = extent.left + width * PIXEL_CENTER,
    y = extent.bottom + height * PIXEL_CENTER,
    sin = Math.sin(angle),
    cos = Math.cos(angle);
  const longer = Math.max(width / height, height / width),
    scale = Math.abs(cos) + Math.abs(sin) * longer;
  const turn: AffineTransform = [cos * scale, sin * scale, -sin * scale, cos * scale, x, y],
    result = transformed(source, concat([1, 0, 0, 1, -x, -y], turn));
  return picture(intersection(extent, result.extent), (area) => result.render(area));
}

export type Corner = readonly [number, number];
export interface Corners {
  readonly topLeft: Corner;
  readonly topRight: Corner;
  readonly bottomRight: Corner;
  readonly bottomLeft: Corner;
}
/** The projection of the unit square to four corners, inverted, as rows of a 3 by 3 matrix. */
function inverseProjection({ topLeft, topRight, bottomRight, bottomLeft }: Corners) {
  const [x0, y0] = bottomLeft,
    [x1, y1] = bottomRight,
    [x2, y2] = topRight,
    [x3, y3] = topLeft;
  const dx = x0 - x1 + x2 - x3,
    dy = y0 - y1 + y2 - y3,
    [ax, ay, bx, by] = [x1 - x2, y1 - y2, x3 - x2, y3 - y2],
    area = ax * by - bx * ay,
    g = (dx * by - bx * dy) / area,
    h = (ax * dy - dx * ay) / area;
  const [a, b, c] = [x1 - x0 + g * x1, x3 - x0 + h * x3, x0],
    [d, e, f] = [y1 - y0 + g * y1, y3 - y0 + h * y3, y0];
  return {
    u: [e - f * h, c * h - b, b * f - c * e],
    v: [f * g - d, a - c * g, c * d - a * f],
    w: [d * h - e * g, b * g - a * h, a * e - b * d],
    area,
  } as const;
}
/** Puts the corners of the image at four points. */
export function projected(source: Picture, corners: Corners): Picture {
  const { extent } = source;
  const { u, v, w, area } = inverseProjection(corners);
  if (!area || isEmpty(extent) || !isBounded(extent)) return NOTHING;
  const points = Object.values<Corner>({ ...corners }),
    across = points.map(([x]) => x),
    up = points.map(([, y]) => y);
  const bounds: Area = {
    left: Math.floor(Math.min(...across)),
    bottom: Math.floor(Math.min(...up)),
    right: Math.ceil(Math.max(...across)),
    top: Math.ceil(Math.max(...up)),
  };
  const along = ([a, b, c]: readonly [number, number, number], x: number, y: number) =>
    a * x + b * y + c;
  let pixels: Raster | undefined;
  return painted(bounds, (x, y, out, at) => {
    const depth = along(w, x, y);
    pixels ??= source.render(extent);
    sampleInto(
      pixels,
      extent.left + (along(u, x, y) / depth) * widthOf(extent),
      extent.bottom + (along(v, x, y) / depth) * heightOf(extent),
      transparentEdge,
      out,
      at,
    );
  });
}
