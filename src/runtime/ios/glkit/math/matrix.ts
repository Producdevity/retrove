/** Column-major float matrices as GLKit lays them out: element (row, column) is at column * order + row. */
export type Matrix = readonly number[];
const PARITY = 2;
/** Positions in a column-major 4x4 matrix. */
const Cell = { ScaleY: 5, ScaleZ: 10, TranslateX: 12, TranslateY: 13, TranslateZ: 14 } as const;

export const MatrixOrder = { Two: 2, Three: 3, Four: 4 } as const;

export function identity(order: number): number[] {
  return Array.from({ length: order * order }, (_, index) => (index % (order + 1) === 0 ? 1 : 0));
}
export const IDENTITY3 = identity(MatrixOrder.Three);
export const IDENTITY4 = identity(MatrixOrder.Four);

const cell = (matrix: Matrix, order: number, row: number, column: number): number =>
  matrix[column * order + row] ?? 0;

/** left * right: the matrix that applies `right` first. */
export function multiply(left: Matrix, right: Matrix, order: number): number[] {
  const result = new Array<number>(order * order).fill(0);
  for (let column = 0; column < order; column++)
    for (let row = 0; row < order; row++) {
      let sum = 0;
      for (let inner = 0; inner < order; inner++)
        sum += cell(left, order, row, inner) * cell(right, order, inner, column);
      result[column * order + row] = sum;
    }
  return result;
}
export function transpose(matrix: Matrix, order: number): number[] {
  const result = new Array<number>(order * order).fill(0);
  for (let column = 0; column < order; column++)
    for (let row = 0; row < order; row++)
      result[row * order + column] = cell(matrix, order, row, column);
  return result;
}
/** The matrix without one row and one column. */
function minor(matrix: Matrix, order: number, skipRow: number, skipColumn: number): number[] {
  const rest: number[] = [];
  for (let column = 0; column < order; column++)
    for (let row = 0; row < order; row++)
      if (row !== skipRow && column !== skipColumn) rest.push(cell(matrix, order, row, column));
  return rest;
}
export function determinant(matrix: Matrix, order: number): number {
  if (order === 1) return matrix[0] ?? 0;
  let sum = 0;
  for (let column = 0; column < order; column++) {
    const sign = column % PARITY === 0 ? 1 : -1;
    sum +=
      sign *
      cell(matrix, order, 0, column) *
      determinant(minor(matrix, order, 0, column), order - 1);
  }
  return sum;
}
export interface Inverse {
  readonly matrix: number[];
  readonly invertible: boolean;
}
/** The inverse by cofactors, or the identity when the determinant is zero. */
export function invert(matrix: Matrix, order: number): Inverse {
  const det = determinant(matrix, order);
  if (det === 0) return { matrix: identity(order), invertible: false };
  const result = new Array<number>(order * order).fill(0);
  for (let column = 0; column < order; column++)
    for (let row = 0; row < order; row++) {
      const sign = (row + column) % PARITY === 0 ? 1 : -1;
      result[row * order + column] =
        (sign * determinant(minor(matrix, order, row, column), order - 1)) / det + 0;
    }
  return { matrix: result, invertible: true };
}
export const invertAndTranspose = (matrix: Matrix, order: number): Inverse => {
  const { matrix: inverse, invertible } = invert(matrix, order);
  return { matrix: transpose(inverse, order), invertible };
};

export type Vector = readonly number[];
/** The upper-left 3x3 of a 4x4 matrix. */
export function upperLeft3(matrix: Matrix): number[] {
  const result: number[] = [];
  for (let column = 0; column < MatrixOrder.Three; column++)
    for (let row = 0; row < MatrixOrder.Three; row++)
      result.push(cell(matrix, MatrixOrder.Four, row, column));
  return result;
}
export function upperLeft2(matrix: Matrix): number[] {
  const result: number[] = [];
  for (let column = 0; column < MatrixOrder.Two; column++)
    for (let row = 0; row < MatrixOrder.Two; row++)
      result.push(cell(matrix, MatrixOrder.Four, row, column));
  return result;
}
export function transformPoint(matrix: Matrix, point: Vector): number[] {
  return Array.from({ length: MatrixOrder.Four }, (_, row) =>
    point.reduce(
      (sum, value, column) => sum + cell(matrix, MatrixOrder.Four, row, column) * value,
      0,
    ),
  );
}
export const translation = (x: number, y: number, z: number): number[] => {
  const result = identity(MatrixOrder.Four);
  result[Cell.TranslateX] = x;
  result[Cell.TranslateY] = y;
  result[Cell.TranslateZ] = z;
  return result;
};
export const scaling = (x: number, y: number, z: number): number[] => {
  const result = identity(MatrixOrder.Four);
  result[0] = x;
  result[Cell.ScaleY] = y;
  result[Cell.ScaleZ] = z;
  return result;
};
/** Rotation about an axis; the axis is normalized, a zero axis rotates nothing. */
export function rotation(radians: number, x: number, y: number, z: number): number[] {
  const length = Math.hypot(x, y, z);
  if (length === 0) return identity(MatrixOrder.Four);
  const [ax, ay, az] = [x / length, y / length, z / length];
  const cos = Math.cos(radians),
    sin = Math.sin(radians),
    inverse = 1 - cos;
  return [
    cos + inverse * ax * ax,
    inverse * ax * ay + az * sin,
    inverse * ax * az - ay * sin,
    0,
    inverse * ax * ay - az * sin,
    cos + inverse * ay * ay,
    inverse * ay * az + ax * sin,
    0,
    inverse * ax * az + ay * sin,
    inverse * ay * az - ax * sin,
    cos + inverse * az * az,
    0,
    0,
    0,
    0,
    1,
  ];
}
