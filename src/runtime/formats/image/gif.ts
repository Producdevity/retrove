import { ALPHA_OFFSET, BYTE_MASK, RGBA_CHANNELS, RGB_CHANNELS } from "./bytes";
import { lzwIndices, rowOrder } from "./gif-lzw";
import { COLOR_ENTRY_BYTES, scanGif, type FrameData } from "./gif-scan";

const MAX_DECODED_BYTES = 0x800_0000;
const Disposal = { Background: 2, Previous: 3 } as const;
/** Delays this short are shown for a tenth of a second, as browsers and ImageIO do. */
const MIN_DELAY = 0.01;
const DEFAULT_DELAY = 0.1;

/** Seconds a frame is shown for; the shortest delays are raised to a tenth of a second. */
export const clampedDelay = (seconds: number): number =>
  seconds <= MIN_DELAY ? DEFAULT_DELAY : seconds;

export interface GifHeader {
  readonly width: number;
  readonly height: number;
  readonly hasGlobalColorMap: boolean;
  readonly loopCount: number;
  readonly frames: number;
  /** Seconds the file asks for each frame, before the minimum is applied. */
  readonly delays: readonly number[];
}
/** What the container says about a GIF without decompressing any frame. */
export function parseGif(bytes: Uint8Array): GifHeader | undefined {
  const parsed = scanGif(bytes);
  if (!parsed) return undefined;
  return {
    width: parsed.width,
    height: parsed.height,
    hasGlobalColorMap: parsed.palette !== undefined,
    loopCount: parsed.loopCount,
    frames: parsed.frames.length,
    delays: parsed.frames.map((frame) => frame.delay),
  };
}
export interface GifFrame {
  /** The whole screen as this frame shows it, in straight RGBA. */
  readonly rgba: Uint8ClampedArray;
  readonly delay: number;
  readonly unclampedDelay: number;
}
export interface GifImage extends GifHeader {
  readonly decoded: readonly GifFrame[];
}

function paint(
  screen: Uint8ClampedArray,
  width: number,
  height: number,
  frame: FrameData,
  indices: Uint8Array,
): void {
  rowOrder(frame).forEach((y, stored) => {
    for (let x = 0; x < frame.width; x++) {
      const index = indices[stored * frame.width + x] ?? 0;
      const px = frame.left + x,
        py = frame.top + y;
      if (index === frame.transparent || px >= width || py >= height) continue;
      const at = (py * width + px) * RGBA_CHANNELS;
      for (let channel = 0; channel < RGB_CHANNELS; channel++)
        screen[at + channel] = frame.palette?.[index * COLOR_ENTRY_BYTES + channel] ?? 0;
      screen[at + ALPHA_OFFSET] = BYTE_MASK;
    }
  });
}
function clearRegion(
  screen: Uint8ClampedArray,
  width: number,
  height: number,
  frame: FrameData,
): void {
  const right = Math.min(width, frame.left + frame.width);
  for (let y = frame.top; y < Math.min(height, frame.top + frame.height); y++)
    screen.fill(0, (y * width + frame.left) * RGBA_CHANNELS, (y * width + right) * RGBA_CHANNELS);
}

/** Every frame composited onto the screen, or undefined when the file is damaged or too large. */
export function decodeGif(bytes: Uint8Array): GifImage | undefined {
  const parsed = scanGif(bytes);
  if (!parsed?.frames.length) return undefined;
  const { width, height } = parsed;
  if (width * height * RGBA_CHANNELS * parsed.frames.length > MAX_DECODED_BYTES) return undefined;
  const screen = new Uint8ClampedArray(width * height * RGBA_CHANNELS);
  const decoded: GifFrame[] = [];
  for (const frame of parsed.frames) {
    const indices = lzwIndices(frame);
    if (!indices) return undefined;
    const saved = frame.disposal === Disposal.Previous ? screen.slice() : undefined;
    paint(screen, width, height, frame, indices);
    decoded.push({
      rgba: screen.slice(),
      unclampedDelay: frame.delay,
      delay: clampedDelay(frame.delay),
    });
    if (saved) screen.set(saved);
    else if (frame.disposal === Disposal.Background) clearRegion(screen, width, height, frame);
  }
  return {
    width,
    height,
    hasGlobalColorMap: parsed.palette !== undefined,
    loopCount: parsed.loopCount,
    frames: decoded.length,
    delays: parsed.frames.map((frame) => frame.delay),
    decoded,
  };
}
