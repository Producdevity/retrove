import { MatrixOrder, type Matrix, type Vector } from "./matrix";

/** x, y, z, w. */
export type Quaternion = readonly [number, number, number, number];
export const QUATERNION_IDENTITY: Quaternion = [0, 0, 0, 1];
/** Below this sine of the half angle slerp falls back to the midpoint. */
const SLERP_EPSILON = 0.001;
const HALF = 0.5;
const QUARTER = 0.25;
const TWO = 2;
const W_INDEX = 3;
const Axis = { X: 0, Y: 1, Z: 2 } as const;

const component = (values: Vector, index: number): number => values[index] ?? 0;
export function multiply(left: Quaternion, right: Quaternion): Quaternion {
  const [x1, y1, z1, w1] = left,
    [x2, y2, z2, w2] = right;
  return [
    w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2,
    w1 * y2 + y1 * w2 + z1 * x2 - x1 * z2,
    w1 * z2 + z1 * w2 + x1 * y2 - y1 * x2,
    w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2,
  ];
}
export function invert(quaternion: Quaternion): Quaternion {
  const [x, y, z, w] = quaternion;
  const scale = 1 / (x * x + y * y + z * z + w * w);
  return [-x * scale, -y * scale, -z * scale, w * scale];
}
/** The vector, with a zero fourth component, turned by the quaternion. */
export function rotate(quaternion: Quaternion, x: number, y: number, z: number): Quaternion {
  return multiply(multiply(quaternion, [x, y, z, 0]), invert(quaternion));
}
export const angle = ([, , , w]: Quaternion): number => TWO * Math.acos(w);
export function axis([x, y, z]: Quaternion): [number, number, number] {
  const scale = 1 / Math.hypot(x, y, z);
  return [x * scale, y * scale, z * scale];
}
const blend = (
  [x1, y1, z1, w1]: Quaternion,
  [x2, y2, z2, w2]: Quaternion,
  first: number,
  second: number,
): Quaternion => [
  x1 * first + x2 * second,
  y1 * first + y2 * second,
  z1 * first + z2 * second,
  w1 * first + w2 * second,
];
export function slerp(start: Quaternion, end: Quaternion, t: number): Quaternion {
  const cosHalf = start.reduce((sum, value, index) => sum + value * (end[index] ?? 0), 0);
  if (Math.abs(cosHalf) >= 1) return start;
  const halfTheta = Math.acos(cosHalf);
  const sinHalf = Math.sqrt(1 - cosHalf * cosHalf);
  if (Math.abs(sinHalf) < SLERP_EPSILON) return blend(start, end, HALF, HALF);
  const from = Math.sin((1 - t) * halfTheta) / sinHalf,
    to = Math.sin(t * halfTheta) / sinHalf;
  return blend(start, end, from, to);
}
/** The rotation a 3x3 (or the upper 3x3 of a 4x4) matrix holds. */
export function fromMatrix(matrix: Matrix, order: number): Quaternion {
  const at = (row: number, column: number) => component(matrix, column * order + row);
  const trace = at(Axis.X, Axis.X) + at(Axis.Y, Axis.Y) + at(Axis.Z, Axis.Z);
  if (trace > 0) {
    const scale = HALF / Math.sqrt(trace + 1);
    return [
      (at(Axis.Z, Axis.Y) - at(Axis.Y, Axis.Z)) * scale,
      (at(Axis.X, Axis.Z) - at(Axis.Z, Axis.X)) * scale,
      (at(Axis.Y, Axis.X) - at(Axis.X, Axis.Y)) * scale,
      QUARTER / scale,
    ];
  }
  const [xx, yy, zz] = [at(Axis.X, Axis.X), at(Axis.Y, Axis.Y), at(Axis.Z, Axis.Z)];
  const largest = xx >= yy && xx >= zz ? Axis.X : yy >= zz ? Axis.Y : Axis.Z;
  const [i, j, k] = [
    largest,
    (largest + 1) % MatrixOrder.Three,
    (largest + TWO) % MatrixOrder.Three,
  ];
  const scale = HALF / Math.sqrt(at(i, i) - at(j, j) - at(k, k) + 1);
  const result = [0, 0, 0, 0];
  result[i] = QUARTER / scale;
  result[j] = (at(j, i) + at(i, j)) * scale;
  result[k] = (at(k, i) + at(i, k)) * scale;
  result[W_INDEX] = (at(k, j) - at(j, k)) * scale;
  const [x = 0, y = 0, z = 0, w = 1] = result;
  return [x, y, z, w];
}
