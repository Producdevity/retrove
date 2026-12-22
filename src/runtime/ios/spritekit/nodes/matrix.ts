/** A 2D affine transform that is written in place, so nothing is allocated per frame. */
export class Matrix {
  a = 1;
  b = 0;
  c = 0;
  d = 1;
  x = 0;
  y = 0;

  reset(): this {
    return this.set(1, 0, 0, 1, 0, 0);
  }
  set(a: number, b: number, c: number, d: number, x: number, y: number): this {
    this.a = a;
    this.b = b;
    this.c = c;
    this.d = d;
    this.x = x;
    this.y = y;
    return this;
  }
  copy(from: Matrix): this {
    return this.set(from.a, from.b, from.c, from.d, from.x, from.y);
  }
  /** Becomes `outer` after a translation, rotation and scale. */
  place(
    outer: Matrix,
    x: number,
    y: number,
    rotation: number,
    xScale: number,
    yScale: number,
  ): this {
    const { a, b, c, d } = outer;
    const left = a * x + c * y + outer.x,
      top = b * x + d * y + outer.y;
    if (rotation === 0) return this.set(a * xScale, b * xScale, c * yScale, d * yScale, left, top);
    const cosine = Math.cos(rotation),
      sine = Math.sin(rotation);
    return this.set(
      (a * cosine + c * sine) * xScale,
      (b * cosine + d * sine) * xScale,
      (c * cosine - a * sine) * yScale,
      (d * cosine - b * sine) * yScale,
      left,
      top,
    );
  }
  /** Becomes this transform followed by `outer`. */
  within(outer: Matrix): this {
    const { a, b, c, d, x, y } = this;
    return this.set(
      outer.a * a + outer.c * b,
      outer.b * a + outer.d * b,
      outer.a * c + outer.c * d,
      outer.b * c + outer.d * d,
      outer.mapX(x, y),
      outer.mapY(x, y),
    );
  }
  /** Becomes the inverse of `from`; a singular transform has none and gives undefined. */
  invert(from: Matrix): this | undefined {
    const { a, b, c, d, x, y } = from,
      determinant = a * d - b * c;
    if (determinant === 0) return undefined;
    return this.set(
      d / determinant,
      -b / determinant,
      -c / determinant,
      a / determinant,
      (c * y - d * x) / determinant,
      (b * x - a * y) / determinant,
    );
  }
  mapX(x: number, y: number): number {
    return this.a * x + this.c * y + this.x;
  }
  mapY(x: number, y: number): number {
    return this.b * x + this.d * y + this.y;
  }
}

/** A growing bounding box. */
export class Bounds {
  left = Infinity;
  bottom = Infinity;
  right = -Infinity;
  top = -Infinity;

  get empty(): boolean {
    return this.right < this.left;
  }
  add(x: number, y: number): void {
    this.left = Math.min(this.left, x);
    this.right = Math.max(this.right, x);
    this.bottom = Math.min(this.bottom, y);
    this.top = Math.max(this.top, y);
  }
  /** Adds the corners of a rectangle seen through `matrix`. */
  addRect(matrix: Matrix, [x, y, width, height]: readonly [number, number, number, number]): void {
    this.add(matrix.mapX(x, y), matrix.mapY(x, y));
    this.add(matrix.mapX(x + width, y), matrix.mapY(x + width, y));
    this.add(matrix.mapX(x, y + height), matrix.mapY(x, y + height));
    this.add(matrix.mapX(x + width, y + height), matrix.mapY(x + width, y + height));
  }
  rect(): [number, number, number, number] {
    return [this.left, this.bottom, this.right - this.left, this.top - this.bottom];
  }
}
