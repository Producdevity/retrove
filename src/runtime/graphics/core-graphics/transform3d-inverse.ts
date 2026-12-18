import { IDENTITY3D, type Transform3D } from "./transform3d";

const SIZE = 4;
const SINGULAR = 1e-12;
/** Matrix cells that must be 0 (and the diagonal ones 1) for a transform that stays in the plane. */
const PLANAR_ZEROS = Object.values({
  M13: 2,
  M14: 3,
  M23: 6,
  M24: 7,
  M31: 8,
  M32: 9,
  M34: 11,
  M43: 14,
});
const PLANAR_ONES = Object.values({ M33: 10, M44: 15 });
const AUGMENTED = SIZE + SIZE;

export function isAffine3D(matrix: Transform3D): boolean {
  return (
    PLANAR_ZEROS.every((index) => matrix[index] === 0) &&
    PLANAR_ONES.every((index) => matrix[index] === 1)
  );
}

/** The inverse by Gauss-Jordan elimination, or undefined when the matrix is singular. */
export function invert3D(matrix: Transform3D): number[] | undefined {
  const rows = Array.from({ length: SIZE }, (_, row) => [
    ...matrix.slice(row * SIZE, row * SIZE + SIZE),
    ...IDENTITY3D.slice(row * SIZE, row * SIZE + SIZE),
  ]);
  for (let column = 0; column < SIZE; column++) {
    let pivot = column;
    for (let row = column + 1; row < SIZE; row++)
      if (Math.abs(rows[row]?.[column] ?? 0) > Math.abs(rows[pivot]?.[column] ?? 0)) pivot = row;
    const chosen = rows[pivot];
    if (!chosen || Math.abs(chosen[column] ?? 0) < SINGULAR) return undefined;
    rows[pivot] = rows[column] ?? chosen;
    rows[column] = chosen;
    const divisor = chosen[column] ?? 1;
    for (let at = 0; at < AUGMENTED; at++) chosen[at] = (chosen[at] ?? 0) / divisor;
    for (const other of rows) {
      if (other === chosen) continue;
      const factor = other[column] ?? 0;
      for (let at = 0; at < AUGMENTED; at++)
        other[at] = (other[at] ?? 0) - factor * (chosen[at] ?? 0);
    }
  }
  return rows.flatMap((row) => row.slice(SIZE));
}
