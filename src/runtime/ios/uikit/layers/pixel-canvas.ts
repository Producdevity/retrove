import type { Point } from "../../../graphics/core-graphics/paths";

type Matrix = readonly [number, number, number, number, number, number];
type Pixel = readonly [number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const BYTE = 255;
const CHANNELS = 4;
const ALPHA = 3;
const PAIR = 2;
const MITER_LIMIT = 10;
const GLYPH_ASPECT = 0.5;
const CENTER = 0.5;
const DEFAULT_FONT_PIXELS = 10;
const COLOR_PATTERN = /rgba\(([\d.e+-]+),([\d.e+-]+),([\d.e+-]+),([\d.e+-]+)\)/;

interface State {
  matrix: Matrix;
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  alpha: number;
  operation: string;
  clip: Box | undefined;
}
interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
interface Subpath {
  readonly points: Point[];
  closed: boolean;
}
/** A canvas element: its context draws into pixels sized by the width and height when first asked. */
export class PixelSurface {
  readonly ownerDocument = { createElement: () => new PixelSurface(1, 1) };
  #context: PixelCanvas | undefined;
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext(): PixelCanvas {
    return (this.#context ??= new PixelCanvas(this.width, this.height, this));
  }
}

function multiply([a1, b1, c1, d1, e1, f1]: Matrix, [a2, b2, c2, d2, e2, f2]: Matrix): Matrix {
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}
function parseColor(style: string): Pixel {
  const match = COLOR_PATTERN.exec(style);
  if (match) {
    const [, red = 0, green = 0, blue = 0, alpha = 1] = match.map(Number);
    return [red, green, blue, alpha];
  }
  if (style === "white") return [BYTE, BYTE, BYTE, 1];
  return [0, 0, 0, 1];
}
function winding(
  polygons: readonly Point[][],
  x: number,
  y: number,
): [crossings: number, turns: number] {
  let [crossings, turns] = [0, 0];
  for (const points of polygons)
    points.forEach(([ax, ay], index) => {
      const [bx, by] = points[(index + 1) % points.length] ?? [ax, ay];
      if (ay <= y === by <= y) return;
      if (x < ax + ((y - ay) / (by - ay)) * (bx - ax)) {
        crossings++;
        turns += by > ay ? 1 : -1;
      }
    });
  return [crossings, turns];
}
const inside = (box: Box, x: number, y: number): boolean =>
  x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
const nearSegment = (a: Point, b: Point, x: number, y: number, half: number): boolean => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const size = dx * dx + dy * dy;
  const along = size ? ((x - a[0]) * dx + (y - a[1]) * dy) / size : 0;
  if (along < 0 || along > 1) return false;
  return Math.hypot(x - (a[0] + dx * along), y - (a[1] + dy * along)) <= half;
};

/**
 * A software 2D canvas for tests: fills, hairline-exact strokes (butt caps, no joins), rectangles,
 * images and text boxes, each pixel decided at its centre. It is not a browser; it checks geometry.
 */
export class PixelCanvas {
  readonly data: Uint8ClampedArray;
  readonly canvas: PixelSurface;
  font = `normal normal ${DEFAULT_FONT_PIXELS}px sans-serif`;
  lineCap = "butt";
  lineJoin = "miter";
  miterLimit = MITER_LIMIT;
  lineDashOffset = 0;
  textBaseline = "alphabetic";
  textAlign = "left";
  shadowColor = "";
  shadowOffsetX = 0;
  shadowOffsetY = 0;
  shadowBlur = 0;
  #state: State = {
    matrix: IDENTITY,
    fillStyle: "rgba(0,0,0,1)",
    strokeStyle: "rgba(0,0,0,1)",
    lineWidth: 1,
    alpha: 1,
    operation: "source-over",
    clip: undefined,
  };
  readonly #stack: State[] = [];
  #paths: Subpath[] = [];
  constructor(
    readonly width: number,
    readonly height: number,
    surface?: PixelSurface,
  ) {
    this.data = new Uint8ClampedArray(width * height * CHANNELS);
    this.canvas = surface ?? new PixelSurface(width, height);
  }
  get fillStyle(): string {
    return this.#state.fillStyle;
  }
  set fillStyle(value: string) {
    this.#state.fillStyle = value;
  }
  set strokeStyle(value: string) {
    this.#state.strokeStyle = value;
  }
  set lineWidth(value: number) {
    this.#state.lineWidth = value;
  }
  set globalAlpha(value: number) {
    this.#state.alpha = value;
  }
  get globalAlpha(): number {
    return this.#state.alpha;
  }
  set globalCompositeOperation(value: string) {
    this.#state.operation = value;
  }
  pixel(x: number, y: number): readonly number[] {
    const at = (Math.floor(y) * this.width + Math.floor(x)) * CHANNELS;
    return Array.from(this.data.subarray(at, at + CHANNELS));
  }
  save(): void {
    this.#stack.push({ ...this.#state });
  }
  restore(): void {
    this.#state = this.#stack.pop() ?? this.#state;
  }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.#state.matrix = [a, b, c, d, e, f];
  }
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.#state.matrix = multiply(this.#state.matrix, [a, b, c, d, e, f]);
  }
  translate(x: number, y: number): void {
    this.transform(1, 0, 0, 1, x, y);
  }
  scale(x: number, y: number): void {
    this.transform(x, 0, 0, y, 0, 0);
  }
  rotate(angle: number): void {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    this.transform(cos, sin, -sin, cos, 0, 0);
  }
  setLineDash(): void {}
  clip(): void {
    const bounds = this.#paths.flatMap(({ points }) => points);
    const [xs, ys] = [bounds.map(([x]) => x), bounds.map(([, y]) => y)];
    this.#state.clip = {
      left: Math.min(...xs),
      top: Math.min(...ys),
      right: Math.max(...xs),
      bottom: Math.max(...ys),
    };
  }
  beginPath(): void {
    this.#paths = [];
  }
  #device(x: number, y: number): Point {
    const [a, b, c, d, e, f] = this.#state.matrix;
    return [a * x + c * y + e, b * x + d * y + f];
  }
  moveTo(x: number, y: number): void {
    this.#paths.push({ points: [this.#device(x, y)], closed: false });
  }
  lineTo(x: number, y: number): void {
    const current = this.#paths.at(-1);
    if (current) current.points.push(this.#device(x, y));
    else this.moveTo(x, y);
  }
  closePath(): void {
    const current = this.#paths.at(-1);
    if (current) current.closed = true;
  }
  rect(x: number, y: number, width: number, height: number): void {
    this.moveTo(x, y);
    this.lineTo(x + width, y);
    this.lineTo(x + width, y + height);
    this.lineTo(x, y + height);
    this.closePath();
  }
  #paint(x: number, y: number, color: Pixel): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const { clip, alpha, operation } = this.#state;
    if (clip && !inside(clip, x + CENTER, y + CENTER)) return;
    const at = (y * this.width + x) * CHANNELS;
    const [red, green, blue, opacity] = color;
    const source = opacity * alpha;
    const backdrop = (this.data[at + ALPHA] ?? 0) / BYTE;
    const additive = operation === "lighter";
    const result = additive ? Math.min(1, backdrop + source) : source + backdrop * (1 - source);
    [red, green, blue].forEach((value, channel) => {
      const old = (this.data[at + channel] ?? 0) * backdrop;
      const mixed = additive ? old + value * source : value * source + old * (1 - source);
      this.data[at + channel] = result ? mixed / result : 0;
    });
    this.data[at + ALPHA] = result * BYTE;
  }
  #cover(inside: (x: number, y: number) => boolean, color: Pixel): void {
    for (let y = 0; y < this.height; y++)
      for (let x = 0; x < this.width; x++)
        if (inside(x + CENTER, y + CENTER)) this.#paint(x, y, color);
  }
  fill(rule: "nonzero" | "evenodd" = "nonzero"): void {
    const polygons = this.#paths.map(({ points }) => points).filter((points) => points.length > 1);
    this.#cover((x, y) => {
      const [crossings, turns] = winding(polygons, x, y);
      return rule === "evenodd" ? crossings % PAIR === 1 : turns !== 0;
    }, parseColor(this.#state.fillStyle));
  }
  stroke(): void {
    const half = (this.#state.lineWidth * Math.sqrt(Math.abs(this.#determinant()))) / PAIR;
    const segments = this.#paths.flatMap(({ points, closed }) => {
      const ring = closed && points[0] ? [...points, points[0]] : points;
      return ring.slice(1).map((point, index): [Point, Point] => [ring[index] ?? point, point]);
    });
    this.#cover(
      (x, y) => segments.some(([a, b]) => nearSegment(a, b, x, y, half)),
      parseColor(this.#state.strokeStyle),
    );
  }
  #determinant(): number {
    const [a, b, c, d] = this.#state.matrix;
    return a * d - b * c;
  }
  fillRect(x: number, y: number, width: number, height: number): void {
    this.save();
    this.beginPath();
    this.rect(x, y, width, height);
    this.fill();
    this.restore();
  }
  measureText(text: string): { width: number } {
    return { width: text.length * this.#fontPixels() * GLYPH_ASPECT };
  }
  #fontPixels(): number {
    return Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? DEFAULT_FONT_PIXELS);
  }
  /** Paints each glyph as a solid box: half an em wide, an em tall, sitting on the baseline. */
  fillText(text: string, x: number, y: number): void {
    const size = this.#fontPixels();
    this.fillRect(x, y - size, this.measureText(text).width, size);
  }
  createImageData(width: number, height: number): { data: Uint8ClampedArray } {
    return { data: new Uint8ClampedArray(width * height * CHANNELS) };
  }
  putImageData(image: { data: Uint8ClampedArray }): void {
    this.data.set(image.data.subarray(0, this.data.length));
  }
  drawImage(source: unknown, x = 0, y = 0, width?: number, height?: number): void {
    const image = source instanceof PixelSurface ? source.getContext() : undefined;
    if (!image) return;
    const [w, h] = [width ?? image.width, height ?? image.height];
    const [a, b, c, d, e, f] = this.#state.matrix;
    const det = a * d - b * c;
    for (let py = 0; py < this.height; py++)
      for (let px = 0; px < this.width; px++) {
        const u = (d * (px + CENTER - e) - c * (py + CENTER - f)) / det - x;
        const v = (a * (py + CENTER - f) - b * (px + CENTER - e)) / det - y;
        if (u >= 0 && v >= 0 && u < w && v < h)
          this.#paint(
            px,
            py,
            image.pixelAt(Math.floor((u / w) * image.width), Math.floor((v / h) * image.height)),
          );
      }
  }
  pixelAt(x: number, y: number): Pixel {
    const [r = 0, g = 0, b = 0, a = 0] = this.pixel(x, y);
    return [r, g, b, a / BYTE];
  }
}
export const isContext = (value: unknown): value is CanvasRenderingContext2D =>
  value instanceof PixelCanvas;
