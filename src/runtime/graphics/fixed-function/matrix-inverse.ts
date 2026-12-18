import { Component } from "./host";
import { MATRIX_ELEMENTS, MATRIX_WIDTH, type Vector4 } from "./matrix";

const SINGULAR_PIVOT = 1e-12;

/** The inverse of a column-major four by four matrix, or undefined when it is singular. */
export function inverse(matrix: Float32Array): Float32Array | undefined {
  if (matrix.length !== MATRIX_ELEMENTS) return undefined;
  const rows = Array.from({ length: MATRIX_WIDTH }, (_, row) => [
    ...Array.from(
      { length: MATRIX_WIDTH },
      (_unused, column) => matrix[column * MATRIX_WIDTH + row] ?? 0,
    ),
    ...Array.from({ length: MATRIX_WIDTH }, (_unused, column) => Number(column === row)),
  ]);
  for (let column = 0; column < MATRIX_WIDTH; column++) {
    let pivot = column;
    for (let row = column + 1; row < MATRIX_WIDTH; row++)
      if (Math.abs(rows[row]?.[column] ?? 0) > Math.abs(rows[pivot]?.[column] ?? 0)) pivot = row;
    const chosen = rows[pivot],
      scale = chosen?.[column] ?? 0;
    if (!chosen || Math.abs(scale) < SINGULAR_PIVOT) return undefined;
    rows[pivot] = rows[column] ?? chosen;
    rows[column] = chosen.map((value) => value / scale);
    for (const [row, values] of rows.entries()) {
      const factor = values[column] ?? 0;
      if (row === column || factor === 0) continue;
      const source = rows[column] ?? [];
      rows[row] = values.map((value, index) => value - factor * (source[index] ?? 0));
    }
  }
  return Float32Array.from({ length: MATRIX_ELEMENTS }, (_, index) => {
    const column = Math.floor(index / MATRIX_WIDTH),
      row = index % MATRIX_WIDTH;
    return rows[row]?.[MATRIX_WIDTH + column] ?? 0;
  });
}

/** `plane` (a row vector) times `matrix`: how a plane moves when points move by the inverse. */
export function planeTimes(plane: Vector4, matrix: Float32Array): Vector4 {
  const dot = (column: number) =>
    plane.reduce((sum, value, row) => sum + value * (matrix[column * MATRIX_WIDTH + row] ?? 0), 0);
  return [dot(Component.X), dot(Component.Y), dot(Component.Z), dot(Component.W)];
}
