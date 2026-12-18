import {
  IDENTITY4,
  MatrixOrder,
  invert,
  invertAndTranspose,
  multiply,
  rotation,
  scaling,
  translation,
  upperLeft2,
  upperLeft3,
  type Matrix,
} from "./matrix";

const rounded = (matrix: readonly number[]): number[] => matrix.map(Math.fround);
/** The state of a GLKMatrixStackRef: the current matrix is the top entry. */
export class MatrixStack {
  readonly #entries: number[][] = [IDENTITY4.slice()];

  get size(): number {
    return this.#entries.length;
  }
  get current(): readonly number[] {
    return this.#entries.at(-1) ?? IDENTITY4;
  }
  push(): void {
    this.#entries.push(this.current.slice());
  }
  /** The base matrix stays: popping it is a no-op. */
  pop(): void {
    if (this.#entries.length > 1) this.#entries.pop();
  }
  load(matrix: Matrix): void {
    this.#replace(matrix);
  }
  /** current = current * matrix. */
  multiply(matrix: Matrix): void {
    this.#replace(multiply(this.current, matrix, MatrixOrder.Four));
  }
  translate(x: number, y: number, z: number): void {
    this.multiply(translation(x, y, z));
  }
  scale(x: number, y: number, z: number): void {
    this.multiply(scaling(x, y, z));
  }
  rotate(radians: number, x: number, y: number, z: number): void {
    this.multiply(rotation(radians, x, y, z));
  }
  matrix3(): number[] {
    return upperLeft3(this.current);
  }
  matrix2(): number[] {
    return upperLeft2(this.current);
  }
  inverse4(): number[] {
    return invert(this.current, MatrixOrder.Four).matrix;
  }
  inverseTranspose4(): number[] {
    return invertAndTranspose(this.current, MatrixOrder.Four).matrix;
  }
  inverse3(): number[] {
    return invert(this.matrix3(), MatrixOrder.Three).matrix;
  }
  inverseTranspose3(): number[] {
    return invertAndTranspose(this.matrix3(), MatrixOrder.Three).matrix;
  }
  #replace(matrix: Matrix): void {
    this.#entries[this.#entries.length - 1] = rounded(matrix);
  }
}
