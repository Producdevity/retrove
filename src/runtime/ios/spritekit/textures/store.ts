import type { SkHost } from "../host";
import { FilteringMode } from "../constants";
import type { Box } from "../nodes/node-state";
import { subframe, type TextureFrame } from "./frame";
import type { TextureImage, TextureLibrary } from "./library";

/** An SKTexture: a promise of an image, whose pixels load when something first needs them. */
export class TextureState {
  filtering: number = FilteringMode.Linear;
  mipmaps = false;
  image: TextureImage | undefined;
  loading: Promise<TextureImage> | undefined;
  /** The texture this one was cut from, which later cuts also refer to. */
  original: TextureState | undefined;
  constructor(readonly resolve: () => Promise<TextureImage>) {}
}

/** The part of the pixels a frame covers, from the bottom left in unit coordinates. */
export function pixelRect(frame: TextureFrame): Box {
  const x0 = frame.u0 + frame.left * frame.ux + frame.bottom * frame.uy,
    x1 = frame.u0 + frame.right * frame.ux + frame.top * frame.uy,
    y0 = 1 - (frame.v0 + frame.left * frame.vx + frame.bottom * frame.vy),
    y1 = 1 - (frame.v0 + frame.right * frame.vx + frame.top * frame.vy);
  return [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)];
}

/** The state behind every SKTexture. */
export class TextureStore {
  readonly #textures = new Map<number, TextureState>();
  constructor(
    private readonly host: Pick<SkHost, "invalid">,
    readonly library: TextureLibrary,
  ) {}

  of(pointer: number): TextureState {
    const texture = this.#textures.get(pointer);
    return texture ?? this.host.invalid("The object is not an SKTexture");
  }
  attach(pointer: number, resolve: () => Promise<TextureImage>): TextureState {
    const texture = new TextureState(resolve);
    this.#textures.set(pointer, texture);
    return texture;
  }
  /** The texture's image, with its size known. */
  async load(texture: TextureState): Promise<TextureImage> {
    if (texture.image) return texture.image;
    return (texture.loading ??= this.#resolve(texture));
  }
  async #resolve(texture: TextureState): Promise<TextureImage> {
    const image = await texture.resolve();
    image.pixels.users++;
    texture.image = image;
    return image;
  }
  /** An image that covers `rect` of another texture, in unit coordinates. */
  async part(texture: TextureState, rect: Readonly<Box>): Promise<TextureImage> {
    const { pixels, frame, width, height } = await this.load(texture.original ?? texture);
    const [, , partWidth, partHeight] = rect;
    return {
      pixels,
      frame: subframe(frame, rect),
      width: width * partWidth,
      height: height * partHeight,
    };
  }
  forget(pointer: number): void {
    const texture = this.#textures.get(pointer);
    this.#textures.delete(pointer);
    if (texture?.image) this.library.release(texture.image.pixels);
  }
}
