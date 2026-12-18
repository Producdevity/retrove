import { MatrixOrder } from "./matrix";

const braces = (values: readonly string[]) => `{${values.join(", ")}}`;
/** Rows of a column-major matrix as they read mathematically. */
const matrixRows = (order: number) => (values: readonly string[]) =>
  `[${Array.from({ length: order }, (_, row) =>
    Array.from({ length: order }, (_, column) => values[column * order + row] ?? "0").join(", "),
  ).join(";\n ")}]`;

export const GlkStringLayout = {
  Vector: braces,
  Matrix2: matrixRows(MatrixOrder.Two),
  Matrix3: matrixRows(MatrixOrder.Three),
  Matrix4: matrixRows(MatrixOrder.Four),
} as const;
