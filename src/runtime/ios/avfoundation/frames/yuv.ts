/** The colors of a picture in 420v or 420f. */
export type YuvMatrix = "601" | "709";
export interface YuvLayout {
  readonly width: number;
  readonly height: number;
  /** Bytes of a row in the plane of brightness and in that of the colors. */
  readonly strides: readonly [number, number];
}
/** The share of red and blue in the brightness. */
const WEIGHTS = {
  "601": { red: 0.299, blue: 0.114 },
  "709": { red: 0.2126, blue: 0.0722 },
} as const;
const HD_LINES = 720;
const FULL = 255;
const Video = { Black: 16, Luma: 219, Chroma: 224 } as const;
const CENTER = 128;
const PIXEL_BYTES = 4;
const Channel = { Green: 1, Blue: 2 } as const;
const CELL = 2;
const CELL_PIXELS = 4;
const HALF = 0.5;

/** The matrix that players assume for a picture that does not name its own. */
export const matrixFor = (height: number): YuvMatrix => (height >= HD_LINES ? "709" : "601");

/** Splits RGBA pixels into a plane of brightness and one of colors at half the size. */
export function yuvPlanes(
  rgba: Uint8ClampedArray,
  { width, height, strides }: YuvLayout,
  full: boolean,
  matrix: YuvMatrix,
): [Uint8Array, Uint8Array] {
  const { red, blue } = WEIGHTS[matrix],
    green = 1 - red - blue,
    lumaScale = full ? 1 : Video.Luma / FULL,
    base = full ? 0 : Video.Black,
    chroma = (full ? FULL : Video.Chroma) / FULL,
    blueScale = (HALF / (1 - blue)) * chroma,
    redScale = (HALF / (1 - red)) * chroma,
    [lumaStride, colorStride] = strides;
  const rows = Math.ceil(height / CELL),
    luma = new Uint8ClampedArray(lumaStride * height),
    colors = new Uint8ClampedArray(colorStride * rows);
  for (let y = 0; y < height; y++)
    for (let x = 0, at = y * width * PIXEL_BYTES; x < width; x++, at += PIXEL_BYTES) {
      const bright =
        red * (rgba[at] ?? 0) +
        green * (rgba[at + Channel.Green] ?? 0) +
        blue * (rgba[at + Channel.Blue] ?? 0);
      luma[y * lumaStride + x] = base + lumaScale * bright;
    }
  for (let y = 0; y < height; y += CELL)
    for (let x = 0; x < width; x += CELL) {
      let [r, g, b] = [0, 0, 0];
      for (let corner = 0; corner < CELL_PIXELS; corner++) {
        const column = Math.min(width - 1, x + (corner % CELL)),
          row = Math.min(height - 1, y + (corner >> 1)),
          at = (row * width + column) * PIXEL_BYTES;
        r += rgba[at] ?? 0;
        g += rgba[at + Channel.Green] ?? 0;
        b += rgba[at + Channel.Blue] ?? 0;
      }
      const bright = red * r + green * g + blue * b,
        at = (y / CELL) * colorStride + x;
      colors[at] = CENTER + ((b - bright) / CELL_PIXELS) * blueScale;
      colors[at + 1] = CENTER + ((r - bright) / CELL_PIXELS) * redScale;
    }
  return [new Uint8Array(luma.buffer), new Uint8Array(colors.buffer)];
}

/** Puts separate planes of blue and red differences together. */
export function interleave(
  planes: { readonly u: Uint8Array; readonly v: Uint8Array; readonly stride: number },
  columns: number,
  rows: number,
  stride: number,
): Uint8Array {
  const colors = new Uint8Array(stride * rows);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < columns; x++) {
      const at = y * stride + x * CELL;
      colors[at] = planes.u[y * planes.stride + x] ?? 0;
      colors[at + 1] = planes.v[y * planes.stride + x] ?? 0;
    }
  return colors;
}

/** Stretches video range to full range, or the other way round, in place. */
export function changeRange(planes: readonly [Uint8Array, Uint8Array], toFull: boolean): void {
  const table = (base: number, span: number, center: number) =>
    Uint8ClampedArray.from({ length: FULL + 1 }, (_, value) =>
      toFull
        ? ((value - base) * FULL) / span + (center ? CENTER : 0)
        : ((value - (center ? CENTER : 0)) * span) / FULL + base,
    );
  const tables = [table(Video.Black, Video.Luma, 0), table(CENTER, Video.Chroma, CENTER)];
  planes.forEach((plane, index) => {
    const map = tables[index];
    if (map) for (let at = 0; at < plane.length; at++) plane[at] = map[plane[at] ?? 0] ?? 0;
  });
}
