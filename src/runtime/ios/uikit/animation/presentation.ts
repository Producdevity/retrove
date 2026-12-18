import type { Matrix } from "../touch/view-data";
import { interpolate, pictureAt } from "./progress";

/** Values a running animation shows in place of the layer's own, which stay unchanged. */
export interface Presented {
  alpha?: number;
  transform?: Matrix;
  contents?: number;
  /** Stored layer values, such as a shape layer's strokeEnd, by key. */
  numbers?: Map<string, number>;
}
export interface PresentedLayer {
  alpha: number;
  transform: Matrix;
  presented?: Presented;
  extras?: { readonly numbers: ReadonlyMap<string, readonly number[]> } | undefined;
}
export interface Track {
  readonly keyPath: string;
  readonly frames: readonly number[];
  readonly times: readonly number[];
  /** The key path names a stored layer value rather than alpha or the transform. */
  readonly stored?: boolean;
}
export const CONTENTS_KEY_PATH = "contents";
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

const angle = ([a, b]: Matrix): number => Math.atan2(b, a);
const scaleX = ([a, b]: Matrix): number => Math.hypot(a, b);
const scaleY = ([, , c, d]: Matrix): number => Math.hypot(c, d);
function rotated(matrix: Matrix, radians: number): Matrix {
  const [a, b, c, d, tx, ty] = matrix;
  const turn = radians - angle(matrix),
    sin = Math.sin(turn),
    cos = Math.cos(turn);
  return [a * cos - b * sin, a * sin + b * cos, c * cos - d * sin, c * sin + d * cos, tx, ty];
}
const ratio = (value: number, current: number): number => (current ? value / current : value);
function scaled([a, b, c, d, tx, ty]: Matrix, x: number, y: number): Matrix {
  return [a * x, b * x, c * y, d * y, tx, ty];
}

interface TransformPath {
  read(matrix: Matrix): number;
  write(matrix: Matrix, value: number): Matrix;
}
const ROTATION: TransformPath = { read: angle, write: rotated };
/** The key paths into a layer's transform that Core Animation can animate, as drawn in 2D. */
const TRANSFORM_PATHS = new Map<string, TransformPath>([
  ["transform.rotation", ROTATION],
  ["transform.rotation.z", ROTATION],
  [
    "transform.scale",
    {
      read: scaleX,
      write: (matrix, value) =>
        scaled(matrix, ratio(value, scaleX(matrix)), ratio(value, scaleY(matrix))),
    },
  ],
  [
    "transform.scale.x",
    {
      read: scaleX,
      write: (matrix, value) => scaled(matrix, ratio(value, scaleX(matrix)), 1),
    },
  ],
  [
    "transform.scale.y",
    {
      read: scaleY,
      write: (matrix, value) => scaled(matrix, 1, ratio(value, scaleY(matrix))),
    },
  ],
  [
    "transform.translation.x",
    {
      read: ([, , , , tx]) => tx,
      write: ([a, b, c, d, , ty], value) => [a, b, c, d, value, ty],
    },
  ],
  [
    "transform.translation.y",
    {
      read: ([, , , , , ty]) => ty,
      write: ([a, b, c, d, tx], value) => [a, b, c, d, tx, value],
    },
  ],
]);
const OPACITY_KEY_PATH = "opacity";

/** The layer's own value for a numeric key path, or undefined when the path cannot be animated. */
export function modelValue(layer: PresentedLayer, keyPath: string): number | undefined {
  if (keyPath === OPACITY_KEY_PATH) return layer.alpha;
  return TRANSFORM_PATHS.get(keyPath)?.read(layer.transform);
}
/** A stored single-number layer value, which is animatable once the layer has set it. */
export function storedValue(layer: PresentedLayer, keyPath: string): number | undefined {
  return layer.extras?.numbers.get(keyPath)?.[0];
}
/** Whether two presentations show the same stored values. */
export function sameNumbers(first: Presented | undefined, second: Presented | undefined): boolean {
  const a = first?.numbers,
    b = second?.numbers;
  return (
    (a?.size ?? 0) === (b?.size ?? 0) &&
    [...(a ?? [])].every(([key, value]) => b?.get(key) === value)
  );
}
/** Adds what `track` shows at `progress` to `shown`. */
export function present(
  shown: Presented,
  layer: PresentedLayer,
  { keyPath, frames, times, stored }: Track,
  progress: number,
): void {
  if (keyPath === CONTENTS_KEY_PATH) {
    shown.contents = pictureAt(frames, times, progress);
    return;
  }
  const value = interpolate(frames, times, progress);
  if (stored) {
    shown.numbers ??= new Map();
    shown.numbers.set(keyPath, value);
    return;
  }
  if (keyPath === OPACITY_KEY_PATH) shown.alpha = value;
  const path = TRANSFORM_PATHS.get(keyPath);
  if (path) shown.transform = path.write(shown.transform ?? layer.transform ?? IDENTITY, value);
}
