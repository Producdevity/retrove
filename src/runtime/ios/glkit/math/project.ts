import { IDENTITY4, MatrixOrder, invert, multiply, transformPoint, type Matrix } from "./matrix";

const HALF = 0.5;
const TWO = 2;
/** x, y, width, height of a viewport. */
export type Viewport = readonly [number, number, number, number];
const ORIGIN: [number, number, number] = [0, 0, 0];

/** Window coordinates of an object-space point, as gluProject computes them. */
export function project(
  point: readonly [number, number, number],
  model: Matrix,
  projection: Matrix,
  viewport: Viewport,
): [number, number, number] {
  const [x, y, z, w] = transformPoint(multiply(projection, model, MatrixOrder.Four), [...point, 1]);
  if (!w) return ORIGIN;
  const [vx, vy, width, height] = viewport;
  return [
    vx + width * (((x ?? 0) / w) * HALF + HALF),
    vy + height * (((y ?? 0) / w) * HALF + HALF),
    ((z ?? 0) / w) * HALF + HALF,
  ];
}
export interface Unprojected {
  readonly point: [number, number, number];
  readonly success: boolean;
}
export function unproject(
  window: readonly [number, number, number],
  model: Matrix,
  projection: Matrix,
  viewport: Viewport,
): Unprojected {
  const { matrix, invertible } = invert(
    multiply(projection, model, MatrixOrder.Four),
    MatrixOrder.Four,
  );
  const [vx, vy, width, height] = viewport;
  const [x, y, z] = window;
  const [ox, oy, oz, ow] = transformPoint(invertible ? matrix : IDENTITY4, [
    ((x - vx) / width) * TWO - 1,
    ((y - vy) / height) * TWO - 1,
    z * TWO - 1,
    1,
  ]);
  if (!invertible || !ow) return { point: ORIGIN, success: false };
  return { point: [(ox ?? 0) / ow, (oy ?? 0) / ow, (oz ?? 0) / ow], success: true };
}
