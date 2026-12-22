import { CHANNELS, ImageFlag } from "./pixels";

export interface BoxRequest {
  /** The whole source image, four bytes to a pixel. */
  readonly source: Uint8Array;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  /** The part of the source the result covers. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly kernelWidth: number;
  readonly kernelHeight: number;
  readonly edge: number;
  readonly background: Uint8Array;
}
/** A kernel has an odd size, with its centre on the pixel. */
const radius = (kernel: number) => kernel >> 1;

/** How many of the `kernel` places around each of `count` positions lie in the image. */
function coverage(from: number, count: number, kernel: number, length: number): Float64Array {
  return new Float64Array(count).map((_, i) => {
    const first = Math.max(0, from + i - radius(kernel)),
      last = Math.min(length - 1, from + i + radius(kernel));
    return last - first + 1;
  });
}
/** Sums over a window of `kernel` pixels along a line that reaches the kernel's radius past both ends. */
function windowSums(line: Uint32Array, kernel: number, into: Uint32Array): void {
  for (let channel = 0; channel < CHANNELS; channel++) {
    let sum = 0;
    for (let i = channel; i < kernel * CHANNELS; i += CHANNELS) sum += line[i] ?? 0;
    for (let i = channel; i < into.length; i += CHANNELS) {
      into[i] = sum;
      sum += (line[i + kernel * CHANNELS] ?? 0) - (line[i] ?? 0);
    }
  }
}
/** The place in the image a position past the edge takes its value from; -1 for none. */
function edgePlace(position: number, length: number, edge: number): number {
  if (position >= 0 && position < length) return position;
  if (edge !== ImageFlag.EdgeExtend) return -1;
  return position < 0 ? 0 : length - 1;
}
function rowSums(request: BoxRequest, row: number, into: Uint32Array): void {
  const { source, sourceWidth, x, kernelWidth, edge, background } = request,
    line = new Uint32Array(into.length + (kernelWidth - 1) * CHANNELS);
  for (let i = 0; i < line.length; i += CHANNELS) {
    const place = edgePlace(x - radius(kernelWidth) + i / CHANNELS, sourceWidth, edge),
      at = (row * sourceWidth + place) * CHANNELS;
    for (let channel = 0; channel < CHANNELS; channel++)
      line[i + channel] = (place < 0 ? background[channel] : source[at + channel]) ?? 0;
  }
  windowSums(line, kernelWidth, into);
}
/** The horizontal sums of every row the kernel reaches, in one array. */
function reachedRows(request: BoxRequest): { rows: Uint32Array; row: (y: number) => number } {
  const { sourceHeight, y, width, height, kernelHeight, kernelWidth, edge, background } = request,
    line = width * CHANNELS,
    first = Math.max(0, y - radius(kernelHeight)),
    last = Math.min(sourceHeight - 1, y + height - 1 + radius(kernelHeight)),
    count = last - first + 1,
    rows = new Uint32Array((count + 1) * line);
  for (let i = 0; i < count; i++)
    rowSums(request, first + i, rows.subarray(i * line, (i + 1) * line));
  // The last row stands for those outside the image.
  for (let i = 0; i < line; i++)
    rows[count * line + i] = (background[i % CHANNELS] ?? 0) * kernelWidth;
  return {
    rows,
    row: (position) => {
      const place = edgePlace(position, sourceHeight, edge);
      return (place < 0 ? count : place - first) * line;
    },
  };
}
/** The mean of the kernel around each pixel, rounded to the nearest value. */
export function boxConvolve(request: BoxRequest): Uint8Array {
  const { sourceWidth, sourceHeight, x, y, width, height, kernelWidth, kernelHeight } = request,
    line = width * CHANNELS,
    reach = radius(kernelHeight),
    { rows, row } = reachedRows(request),
    truncates = request.edge === ImageFlag.TruncateKernel,
    columnsIn = coverage(x, width, kernelWidth, sourceWidth),
    rowsIn = coverage(y, height, kernelHeight, sourceHeight),
    result = new Uint8Array(line * height),
    sums = new Float64Array(line);
  const add = (from: number, sign: number) => {
    for (let i = 0; i < line; i++) sums[i] = (sums[i] ?? 0) + sign * (rows[from + i] ?? 0);
  };
  for (let i = -reach; i < reach; i++) add(row(y + i), 1);
  for (let j = 0; j < height; j++) {
    add(row(y + j + reach), 1);
    for (let i = 0; i < line; i++) {
      const covered = (columnsIn[Math.floor(i / CHANNELS)] ?? 0) * (rowsIn[j] ?? 0),
        whole = kernelWidth * kernelHeight;
      result[j * line + i] = Math.round((sums[i] ?? 0) / (truncates ? covered : whole));
    }
    add(row(y + j - reach), -1);
  }
  if (request.edge === ImageFlag.CopyInPlace) keepEdges(request, result, columnsIn, rowsIn);
  return result;
}
/** Pixels whose kernel leaves the image stay as they are in the source. */
function keepEdges(
  { source, sourceWidth, x, y, width, height, kernelWidth, kernelHeight }: BoxRequest,
  result: Uint8Array,
  columnsIn: Float64Array,
  rowsIn: Float64Array,
): void {
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      if (columnsIn[i] === kernelWidth && rowsIn[j] === kernelHeight) continue;
      const from = ((y + j) * sourceWidth + x + i) * CHANNELS;
      result.set(source.subarray(from, from + CHANNELS), (j * width + i) * CHANNELS);
    }
}
