import { tag } from "../../../audio/files/audio-file-format";
import type { MediaParts } from "../../media/media-functions";
import type { PixelBuffer } from "../../media/pixels/pixel-buffers";
import { AvError } from "../constants";
import { MediaFailure } from "../element";
import { canvasContext } from "../frames/pixels";
import type { Canvas2D } from "../frames/pixels";
import type { PictureSettings, Scaling } from "../settings/picture-settings";
import { matrixFor } from "../frames/yuv";

const READ_ONLY = 1;
const PIXEL_BYTES = 4;
const BYTE_BITS = 8;
const HALF = 2;
/** kCVPixelFormatType_32ARGB, which has a number for its code. */
const ALPHA_FIRST = 32;
interface Layout {
  readonly format: VideoPixelFormat;
  readonly full?: boolean;
  /** Turns every pixel so that its alpha is the last byte. */
  readonly turned?: boolean;
}
/** The pixel formats that a browser takes, by the code of the pixel buffer. */
const LAYOUTS: ReadonlyMap<number, Layout> = new Map<number, Layout>([
  [tag("BGRA"), { format: "BGRX" }],
  [tag("RGBA"), { format: "RGBX" }],
  [ALPHA_FIRST, { format: "RGBX", turned: true }],
  [tag("ABGR"), { format: "BGRX", turned: true }],
  [tag("420v"), { format: "NV12" }],
  [tag("420f"), { format: "NV12", full: true }],
  [tag("y420"), { format: "I420" }],
  [tag("f420"), { format: "I420", full: true }],
]);
export const canEncodePixels = (code: number): boolean => LAYOUTS.has(code);

function turned(bytes: Uint8Array): Uint8Array {
  const words = new Uint32Array(bytes.slice().buffer);
  for (let index = 0; index < words.length; index++) {
    const word = words[index] ?? 0;
    words[index] = (word >>> BYTE_BITS) | (word << (BYTE_BITS * (PIXEL_BYTES - 1)));
  }
  return new Uint8Array(words.buffer);
}
function colors(height: number, full: boolean): VideoColorSpaceInit {
  const matrix = matrixFor(height) === "601" ? "smpte170m" : "bt709";
  return { matrix, primaries: "bt709", transfer: "bt709", fullRange: full };
}

/** The pixels of a CVPixelBuffer as a frame of the browser, with a copy of its memory. */
async function bufferFrame(
  { host, images }: MediaParts,
  pointer: number,
  { planes, width, height, format }: PixelBuffer,
  timestamp: number,
): Promise<VideoFrame> {
  const layout = LAYOUTS.get(format.code);
  if (!layout)
    throw new MediaFailure(AvError.InvalidSourceMedia, "The pixel format cannot be encoded");
  // Brings what the graphics processor drew into the buffer to its memory.
  await images.pixels.lock(pointer, READ_ONLY);
  try {
    let bytes = new Uint8Array(
      planes.reduce((total, plane) => total + plane.bytesPerRow * plane.height, 0),
    );
    const places: PlaneLayout[] = [];
    let at = 0;
    for (const { address, bytesPerRow, height: rows } of planes) {
      bytes.set(host.cpu.read(address, bytesPerRow * rows), at);
      places.push({ offset: at, stride: bytesPerRow });
      at += bytesPerRow * rows;
    }
    if (layout.turned) bytes = Uint8Array.from(turned(bytes));
    return new VideoFrame(bytes, {
      format: layout.format,
      codedWidth: width,
      codedHeight: height,
      timestamp,
      layout: places,
      ...(planes.length > 1 ? { colorSpace: colors(height, layout.full ?? false) } : {}),
    });
  } finally {
    images.pixels.unlock(pointer, READ_ONLY);
  }
}

/** Where a picture goes in a frame of another size. */
function placed(
  source: { readonly width: number; readonly height: number },
  { width, height }: PictureSettings,
  scaling: Scaling,
): readonly [number, number, number, number] {
  if (scaling === "fill") return [0, 0, width, height];
  const across = width / source.width,
    down = height / source.height,
    scale = scaling === "cover" ? Math.max(across, down) : Math.min(across, down),
    [w, h] = [source.width * scale, source.height * scale];
  return [(width - w) / HALF, (height - h) / HALF, w, h];
}

/** Makes frames of the size that an encoder wants. */
export class FrameScaler {
  #context: Canvas2D | undefined;
  constructor(private readonly settings: PictureSettings) {}

  async buffer(media: MediaParts, pointer: number, timestamp: number): Promise<VideoFrame> {
    const buffer = media.images.pixels.get(pointer);
    if (!buffer) throw new MediaFailure(AvError.InvalidSourceMedia, "The sample has no picture");
    const frame = await bufferFrame(media, pointer, buffer, timestamp),
      { width, height } = this.settings;
    if (buffer.width === width && buffer.height === height) return frame;
    try {
      return this.draw(frame, buffer, timestamp);
    } finally {
      frame.close();
    }
  }
  /** Anything that a canvas can draw, at the size of the video. */
  draw(
    source: CanvasImageSource,
    size: { readonly width: number; readonly height: number },
    timestamp: number,
  ): VideoFrame {
    const { width, height, scaling } = this.settings,
      context = (this.#context ??= canvasContext(width, height)),
      place = placed(size, this.settings, scaling);
    context.fillStyle = "black";
    context.fillRect(0, 0, width, height);
    context.drawImage(source, ...place);
    return new VideoFrame(context.canvas, { timestamp });
  }
}
