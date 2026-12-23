import { applyToRect, type AffineTransform } from "../../../graphics/core-graphics/affine";

/** Whole pixels of an image, from its lower left corner; the edges can be infinite. */
export interface Area {
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
  readonly top: number;
}
type Rect = readonly [number, number, number, number];

const FLOAT_MAXIMUM = 3.4028234663852886e38;
const HALF = 0.5;
/** Edges this close to a pixel boundary are on it: guests compute them as 32-bit floats. */
const TOLERANCE = 1e-3;

export const NOWHERE: Area = { left: 0, bottom: 0, right: 0, top: 0 };
export const EVERYWHERE: Area = {
  left: -Infinity,
  bottom: -Infinity,
  right: Infinity,
  top: Infinity,
};
export const isEmpty = ({ left, bottom, right, top }: Area): boolean =>
  !(right > left && top > bottom);
export const isBounded = (area: Area): boolean =>
  [area.left, area.bottom, area.right, area.top].every(Number.isFinite);
export const widthOf = ({ left, right }: Area): number => right - left;
export const heightOf = ({ bottom, top }: Area): number => top - bottom;
export const areaOf = (left: number, bottom: number, width: number, height: number): Area => ({
  left,
  bottom,
  right: left + width,
  top: bottom + height,
});

export function intersection(first: Area, second: Area): Area {
  const shared = {
    left: Math.max(first.left, second.left),
    bottom: Math.max(first.bottom, second.bottom),
    right: Math.min(first.right, second.right),
    top: Math.min(first.top, second.top),
  };
  return isEmpty(shared) ? NOWHERE : shared;
}
export function union(first: Area, second: Area): Area {
  if (isEmpty(first)) return second;
  if (isEmpty(second)) return first;
  return {
    left: Math.min(first.left, second.left),
    bottom: Math.min(first.bottom, second.bottom),
    right: Math.max(first.right, second.right),
    top: Math.max(first.top, second.top),
  };
}
export function outset(area: Area, across: number, up = across): Area {
  if (isEmpty(area)) return area;
  const { left, bottom, right, top } = area;
  return { left: left - across, bottom: bottom - up, right: right + across, top: top + up };
}
export const sameArea = (first: Area, second: Area): boolean =>
  first.left === second.left &&
  first.bottom === second.bottom &&
  first.right === second.right &&
  first.top === second.top;

/** The pixels a rectangle touches, as CGRectIntegral. */
export function touched([x, y, width, height]: Rect): Area {
  const infinite = (size: number) => Math.abs(size) >= FLOAT_MAXIMUM * HALF;
  // Adding 0 turns a negative zero into the usual one.
  const low = (start: number, size: number) =>
    infinite(size) ? -Infinity : Math.floor(Math.min(start, start + size) + TOLERANCE) + 0;
  const high = (start: number, size: number) =>
    infinite(size) ? Infinity : Math.ceil(Math.max(start, start + size) - TOLERANCE) + 0;
  if (!width || !height || Number.isNaN(x + y + width + height)) return NOWHERE;
  return {
    left: low(x, width),
    bottom: low(y, height),
    right: high(x, width),
    top: high(y, height),
  };
}
export function rectOf(area: Area): [number, number, number, number] {
  if (isEmpty(area)) return [Infinity, Infinity, 0, 0];
  const span = (low: number, high: number): [number, number] =>
    Number.isFinite(high - low) ? [low, high - low] : [-FLOAT_MAXIMUM * HALF, FLOAT_MAXIMUM];
  const [x, width] = span(area.left, area.right),
    [y, height] = span(area.bottom, area.top);
  return [x, y, width, height];
}
/** The pixels the transformed area touches. */
export function transformedArea(area: Area, transform: AffineTransform): Area {
  if (isEmpty(area)) return NOWHERE;
  if (!isBounded(area)) return EVERYWHERE;
  return touched(applyToRect(transform, [area.left, area.bottom, widthOf(area), heightOf(area)]));
}
