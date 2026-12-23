import type { SpriteContent } from "../nodes/node-state";
import { subframe, WHOLE_FRAME } from "../textures/frame";
import { TexturePixels } from "../textures/pixels";
import { TextureState } from "../textures/store";

const HAVE_METADATA = 1;
const PIXEL_BYTES = 4;
const HAVE_CURRENT_DATA = 2;
/** How long a new node waits to learn how large its video is. */
const METADATA_TIMEOUT_MS = 5000;

/** Resolves once the element knows its size, has failed, or has taken too long. */
export async function sizeKnown(element: HTMLVideoElement): Promise<void> {
  if (element.readyState >= HAVE_METADATA || element.error) return;
  const finished = new AbortController(),
    { signal } = finished;
  await new Promise<void>((resolve) => {
    const done = () => resolve();
    const timer = setTimeout(done, METADATA_TIMEOUT_MS);
    element.addEventListener("loadedmetadata", done, { signal });
    element.addEventListener("error", done, { signal });
    signal.addEventListener("abort", () => clearTimeout(timer));
  });
  finished.abort();
}

/** Makes a sprite show the current frame of whatever element `video` finds. */
export class VideoPicture {
  readonly #pixels = TexturePixels.of({
    width: 1,
    height: 1,
    rgba: new Uint8ClampedArray(PIXEL_BYTES),
  });
  readonly #skin = new TextureState(() => Promise.reject(new Error("A video has no image")), {});
  /** The size of the picture without the padding some movies are encoded with. */
  #size: readonly [number, number] | undefined;

  constructor(
    private readonly video: () => HTMLVideoElement | undefined,
    content: SpriteContent,
  ) {
    Object.defineProperty(content, "skin", { get: () => this.#current() });
  }
  showSize(size: readonly [number, number]): void {
    this.#size = size;
  }
  /** The texture to draw, or nothing before the first frame. */
  #current(): TextureState | undefined {
    const element = this.video();
    if (!element || element.readyState < HAVE_CURRENT_DATA) return undefined;
    const { videoWidth, videoHeight, currentTime } = element;
    this.#pixels.live = { element, stamp: currentTime };
    const [width, height] = this.#size ?? [videoWidth, videoHeight];
    if (this.#skin.image?.width !== width || this.#skin.image.height !== height) {
      const across = Math.min(1, width / videoWidth),
        down = Math.min(1, height / videoHeight);
      this.#skin.image = {
        pixels: this.#pixels,
        frame: subframe(WHOLE_FRAME, [0, 1 - down, across, down]),
        ...{ width, height },
      };
    }
    return this.#skin;
  }
  close(): void {
    this.#pixels.dispose();
  }
}
