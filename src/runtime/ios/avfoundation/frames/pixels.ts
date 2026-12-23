import { tag } from "../../../audio/files/audio-file-format";
import type { Picture } from "./picture";
import { changeRange, interleave, matrixFor, yuvPlanes } from "./yuv";
import type { YuvMatrix } from "./yuv";

/** The pixel formats that pictures are given in. */
export const PixelCode = { Bgra: tag("BGRA"), Video: tag("420v"), Full: tag("420f") } as const;
const CODES: readonly number[] = Object.values(PixelCode);
export const isPictureFormat = (code: number): boolean => CODES.includes(code);

/** The pixels wanted: a format of `PixelCode`, a size and the bytes of a row in each plane. */
export interface PixelRequest {
  readonly code: number;
  readonly width: number;
  readonly height: number;
  readonly strides: readonly number[];
}
export interface PixelPlanes {
  readonly planes: readonly Uint8Array[];
  /** Absent for RGB. */
  readonly matrix?: YuvMatrix;
}
export type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const PIXEL_BYTES = 4;
const HALF = 2;
const GREEN_ALPHA = 0xff00ff00;
const BYTE = 0xff;
const RED_SHIFT = 16;
const MATRICES: Readonly<Record<string, YuvMatrix>> = {
  bt709: "709",
  smpte170m: "601",
  bt470bg: "601",
};

/** A canvas of the page that pictures are read through, kept between pictures of one size. */
export class PictureCanvas {
  #context: Canvas2D | undefined;
  #size = "";
  /** A cleared canvas of this size. */
  context(width: number, height: number): Canvas2D {
    const size = `${width}x${height}`;
    if (!this.#context || this.#size !== size) {
      this.#context = canvasContext(width, height);
      this.#size = size;
    } else {
      this.#context.setTransform(1, 0, 0, 1, 0, 0);
      this.#context.clearRect(0, 0, width, height);
    }
    return this.#context;
  }
  /** The picture's pixels at the size as RGBA. */
  rgba(picture: Picture, width: number, height: number): Uint8ClampedArray {
    const context = this.context(width, height);
    context.drawImage(picture.source, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data;
  }
}
export function canvasContext(width: number, height: number): Canvas2D {
  if (typeof OffscreenCanvas !== "undefined") {
    const context = new OffscreenCanvas(width, height).getContext("2d", {
      willReadFrequently: true,
    });
    if (context) return context;
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("The browser has no canvas to read pictures with.");
  return context;
}

/** Swaps red and blue, and spreads the rows to `stride`. */
export function bgraRows(
  rgba: Uint8ClampedArray,
  { width, height }: { readonly width: number; readonly height: number },
  stride: number,
): Uint8Array {
  const output = new Uint32Array((stride * height) / PIXEL_BYTES),
    input = new Uint32Array(rgba.buffer, rgba.byteOffset, width * height),
    row = stride / PIXEL_BYTES;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const pixel = input[y * width + x] ?? 0;
      output[y * row + x] =
        (pixel & GREEN_ALPHA) | ((pixel & BYTE) << RED_SHIFT) | ((pixel >>> RED_SHIFT) & BYTE);
    }
  return new Uint8Array(output.buffer);
}

/** The planes of any picture that has been drawn. */
export function drawnPlanes(rgba: Uint8ClampedArray, request: PixelRequest): PixelPlanes {
  const { code, width, height, strides } = request,
    [first = width, second = width] = strides;
  if (code === PixelCode.Bgra) return { planes: [bgraRows(rgba, request, first)] };
  const matrix = matrixFor(height);
  return {
    planes: yuvPlanes(
      rgba,
      { width, height, strides: [first, second] },
      code === PixelCode.Full,
      matrix,
    ),
    matrix,
  };
}

/** Copies the decoder's own pixels, when they need no scaling and no other color conversion. */
async function copiedPlanes(
  frame: VideoFrame,
  { code, width, height, strides }: PixelRequest,
): Promise<PixelPlanes | undefined> {
  const { format, visibleRect, colorSpace } = frame,
    matrix = MATRICES[colorSpace.matrix ?? ""] ?? matrixFor(height);
  if (visibleRect?.width !== width || visibleRect.height !== height) return undefined;
  if (code === PixelCode.Bgra || (format !== "NV12" && format !== "I420")) return undefined;
  const [lumaStride = width, colorStride = width] = strides,
    columns = Math.ceil(width / HALF),
    rows = Math.ceil(height / HALF),
    lumaBytes = lumaStride * height,
    planar = format === "I420",
    part = columns * rows;
  const layout = planar
    ? [
        { offset: 0, stride: lumaStride },
        { offset: lumaBytes, stride: columns },
        { offset: lumaBytes + part, stride: columns },
      ]
    : [
        { offset: 0, stride: lumaStride },
        { offset: lumaBytes, stride: colorStride },
      ];
  const bytes = new Uint8Array(lumaBytes + (planar ? part + part : colorStride * rows));
  await frame.copyTo(bytes, { layout });
  const color = bytes.subarray(lumaBytes),
    planes: [Uint8Array, Uint8Array] = [
      bytes.subarray(0, lumaBytes),
      planar
        ? interleave(
            { u: color.subarray(0, part), v: color.subarray(part), stride: columns },
            columns,
            rows,
            colorStride,
          )
        : color,
    ];
  const full = code === PixelCode.Full;
  if ((colorSpace.fullRange ?? false) !== full) changeRange(planes, full);
  return { planes, matrix };
}

/** The pixels of a picture, scaled to the size that is asked for. */
export async function picturePlanes(
  picture: Picture,
  request: PixelRequest,
  canvas: PictureCanvas,
): Promise<PixelPlanes> {
  const { frame } = picture;
  // A decoder may refuse to give its pixels out; the canvas can always read them.
  const copied = frame && (await copiedPlanes(frame, request).catch(() => undefined));
  return copied ?? drawnPlanes(canvas.rgba(picture, request.width, request.height), request);
}
