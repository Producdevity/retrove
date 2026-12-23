import type { GuestMemory } from "../../memory/guest-memory";
import type { GuestArguments } from "../objc/host";
import { boxConvolve } from "./box-convolve";
import {
  CHANNELS,
  ImageError,
  ImageFlag,
  readBuffer,
  readPixels,
  writePixels,
  type ImageBuffer,
} from "./pixels";
import { argumentReader } from "./vectors";

const EDGE_STYLES = [
  ImageFlag.CopyInPlace,
  ImageFlag.BackgroundColorFill,
  ImageFlag.EdgeExtend,
  ImageFlag.TruncateKernel,
] as const;
const EDGE_MASK = EDGE_STYLES.reduce((mask, flag) => mask | flag, 0);
const BOX_FLAGS =
  EDGE_MASK | ImageFlag.LeaveAlphaUnchanged | ImageFlag.DoNotTile | ImageFlag.GetTempBufferSize;
const OPAQUE_BYTE = 255;

interface BoxArguments {
  readonly source: ImageBuffer;
  readonly target: ImageBuffer;
  readonly x: number;
  readonly y: number;
  readonly kernelHeight: number;
  readonly kernelWidth: number;
  readonly flags: number;
}
function boxError({ source, target, x, y, kernelHeight, kernelWidth, flags }: BoxArguments) {
  if (flags & ~BOX_FLAGS) return ImageError.UnknownFlag;
  if (!(kernelHeight & kernelWidth & 1)) return ImageError.InvalidKernelSize;
  if (!EDGE_STYLES.some((style) => style === (flags & EDGE_MASK)))
    return ImageError.InvalidEdgeStyle;
  if (x < 0) return ImageError.InvalidOffsetX;
  if (y < 0) return ImageError.InvalidOffsetY;
  if (x + target.width > source.width || y + target.height > source.height)
    return ImageError.RegionLargerThanInput;
  return ImageError.None;
}
/** Alpha is the first byte of a pixel; it comes from the source instead of the result. */
function keepAlpha(source: Uint8Array, { source: { width }, target, x, y }: BoxArguments) {
  return (pixels: Uint8Array) => {
    for (let j = 0; j < target.height; j++)
      for (let i = 0; i < target.width; i++)
        pixels[(j * target.width + i) * CHANNELS] =
          source[((y + j) * width + x + i) * CHANNELS] ?? 0;
  };
}
/** vImageBoxConvolve_ARGB8888, which needs none of the temporary memory an app may offer. */
function convolve(memory: GuestMemory, args: GuestArguments): number {
  const { word } = argumentReader(args),
    source = readBuffer(memory, word()),
    target = readBuffer(memory, word());
  word();
  const [x, y] = [word() | 0, word() | 0],
    [kernelHeight, kernelWidth] = [word(), word()],
    background = word(),
    flags = word();
  if (!source || !target) return ImageError.NullPointer;
  const box = { source, target, x, y, kernelHeight, kernelWidth, flags },
    error = boxError(box),
    edge = flags & EDGE_MASK;
  if (error || flags & ImageFlag.GetTempBufferSize) return error;
  if (edge === ImageFlag.BackgroundColorFill && !background) return ImageError.NullPointer;
  if (!target.width || !target.height) return ImageError.None;
  const pixels = readPixels(memory, source, source.width, source.height);
  const result = boxConvolve({
    source: pixels,
    sourceWidth: source.width,
    sourceHeight: source.height,
    x,
    y,
    width: target.width,
    height: target.height,
    kernelWidth,
    kernelHeight,
    edge,
    background:
      edge === ImageFlag.BackgroundColorFill
        ? memory.read(background, CHANNELS).slice()
        : new Uint8Array(CHANNELS),
  });
  if (flags & ImageFlag.LeaveAlphaUnchanged) keepAlpha(pixels, box)(result);
  writePixels(memory, target, result);
  return ImageError.None;
}
/** `count` signed integers, or zeros for a null pointer. */
function integers(memory: GuestMemory, address: number, bytes: number, count: number): number[] {
  if (!address) return Array.from({ length: count }, () => 0);
  const { buffer } = memory.read(address, count * bytes).slice();
  return [
    ...(bytes === Int16Array.BYTES_PER_ELEMENT ? new Int16Array(buffer) : new Int32Array(buffer)),
  ];
}
/** vImageMatrixMultiply_ARGB8888: each result channel is a column of the matrix over the divisor. */
function multiply(memory: GuestMemory, args: GuestArguments): number {
  const { word } = argumentReader(args),
    source = readBuffer(memory, word()),
    target = readBuffer(memory, word()),
    matrixAt = word(),
    divisor = word() | 0,
    before = integers(memory, word(), Int16Array.BYTES_PER_ELEMENT, CHANNELS),
    after = integers(memory, word(), Int32Array.BYTES_PER_ELEMENT, CHANNELS);
  if (!source || !target || !matrixAt) return ImageError.NullPointer;
  if (word() & ~ImageFlag.DoNotTile) return ImageError.UnknownFlag;
  if (!divisor) return ImageError.InvalidParameter;
  if (target.width > source.width || target.height > source.height)
    return ImageError.RegionLargerThanInput;
  const matrix = integers(memory, matrixAt, Int16Array.BYTES_PER_ELEMENT, CHANNELS * CHANNELS),
    pixels = readPixels(memory, source, target.width, target.height),
    result = new Uint8Array(pixels.length);
  for (let i = 0; i < pixels.length; i += CHANNELS)
    for (let column = 0; column < CHANNELS; column++) {
      let sum = after[column] ?? 0;
      for (let row = 0; row < CHANNELS; row++)
        sum +=
          ((pixels[i + row] ?? 0) + (before[row] ?? 0)) * (matrix[row * CHANNELS + column] ?? 0);
      result[i + column] = Math.max(0, Math.min(OPAQUE_BYTE, Math.floor(sum / divisor)));
    }
  writePixels(memory, target, result);
  return ImageError.None;
}
/** The vImage functions blur and tint effects are made with. */
export function vImageFunctions(
  memory: GuestMemory,
): Record<string, (args: GuestArguments) => number> {
  return {
    _vImageBoxConvolve_ARGB8888: (args) => convolve(memory, args),
    _vImageMatrixMultiply_ARGB8888: (args) => multiply(memory, args),
  };
}
