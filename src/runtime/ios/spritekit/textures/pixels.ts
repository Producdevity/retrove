import type { DecodedImage } from "../../../formats/cgbi";

/** A picture that keeps changing, such as a video. */
export interface LivePicture {
  readonly element: HTMLVideoElement;
  /** Changes with every new frame. */
  readonly stamp: number;
}
/**
 * The pixels one or more textures share. Pixels that can be loaded again are dropped once every
 * renderer that wanted them has its own copy.
 */
export class TexturePixels {
  width = 0;
  height = 0;
  image: DecodedImage | undefined;
  /** Textures using these pixels. */
  users = 0;
  /** What to show in place of the pixels. */
  live: LivePicture | undefined;
  readonly #disposers = new Set<() => void>();
  #loading: Promise<void> | undefined;

  constructor(
    private readonly read: (() => Promise<DecodedImage>) | undefined,
    /** Whether the color channels are already multiplied by alpha. */
    readonly premultiplied = false,
  ) {}
  static of(image: DecodedImage, premultiplied = false): TexturePixels {
    const pixels = new TexturePixels(undefined, premultiplied);
    pixels.#store(image);
    return pixels;
  }
  #store(image: DecodedImage): void {
    this.image = image;
    this.width = image.width;
    this.height = image.height;
  }
  async load(): Promise<DecodedImage> {
    const { read } = this;
    if (!this.image && read) {
      await (this.#loading ??= read()
        .then((image) => this.#store(image))
        .finally(() => {
          this.#loading = undefined;
        }));
    }
    if (!this.image) throw new Error("SpriteKit texture pixels are gone");
    return this.image;
  }
  /** Forgets pixels that `load` can bring back. */
  drop(): void {
    if (this.read) this.image = undefined;
  }
  /** Runs `task` once no texture uses the pixels. */
  onDispose(task: () => void): void {
    this.#disposers.add(task);
  }
  dispose(): void {
    for (const task of this.#disposers) task();
    this.#disposers.clear();
    this.image = undefined;
  }
}

const MISSING_SIDE = 128;
const CROSS_WIDTH = 8;
const CHANNELS = 4;
const OPAQUE = 0xff;
/** What a texture whose file is missing shows: a red cross on white. */
export function missingImage(): DecodedImage {
  const rgba = new Uint8ClampedArray(MISSING_SIDE * MISSING_SIDE * CHANNELS).fill(OPAQUE);
  for (let y = 0; y < MISSING_SIDE; y++)
    for (let x = 0; x < MISSING_SIDE; x++)
      if (Math.abs(x - y) < CROSS_WIDTH || Math.abs(MISSING_SIDE - 1 - x - y) < CROSS_WIDTH) {
        const at = (y * MISSING_SIDE + x) * CHANNELS;
        rgba.fill(0, at + 1, at + CHANNELS - 1);
      }
  return { width: MISSING_SIDE, height: MISSING_SIDE, rgba };
}
