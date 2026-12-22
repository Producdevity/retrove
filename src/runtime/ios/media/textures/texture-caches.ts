import { IMAGE_TEXTURE_CALLS, ImageTextureWord } from "../../../graphics/gles/image-textures";
import { WORD_BYTES } from "../../abi/scalars";
import type { Images } from "../formats/image-format-functions";
import type { MediaHost } from "../objects/media-host";
import { MediaObjects } from "../objects/media-objects";
import { VideoStatus } from "../pixels/pixel-buffers";
import type { Plane } from "../pixels/pixel-buffers";

const MILLISECONDS = 1000;

/** How a texture reads the plane it shows. */
export interface TextureLayout extends Pick<Plane, "address" | "bytesPerRow" | "width" | "height"> {
  readonly format: number;
  readonly type: number;
}
interface Retired {
  readonly name: number;
  readonly descriptor: number;
  readonly since: number;
}
interface Cache {
  readonly context: number;
  /** Seconds that a released texture stays, zero for as long as the cache. */
  readonly maximumAge: number;
  retired: Retired[];
  closed: boolean;
}
export interface Texture {
  readonly name: number;
  readonly descriptor: number;
  /** The CVPixelBuffer the texture shows. */
  readonly image: number;
  readonly cache: Cache;
}

/** CVOpenGLESTextureCache and the textures that show pixel buffers. */
export class TextureCaches {
  private readonly caches: MediaObjects<Cache>;
  private readonly textures: MediaObjects<Texture>;
  /** The live textures of each pixel buffer. */
  private readonly shown = new Map<number, Set<Texture>>();
  constructor(
    private readonly host: MediaHost,
    private readonly images: Images,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.caches = new MediaObjects<Cache>(host, "CVOpenGLESTextureCache", {
      dispose: async (cache) => {
        cache.closed = true;
        await this.remove(cache, () => true);
        await host.release(cache.context);
      },
      describe: ({ maximumAge }) => `CVOpenGLESTextureCache maximumTextureAge=${maximumAge}`,
    });
    this.textures = new MediaObjects<Texture>(host, "CVOpenGLESTexture", {
      dispose: async (texture, pointer) => {
        await images.attachments.clear(pointer);
        await this.retire(texture);
      },
      describe: ({ name }) => `CVOpenGLESTexture name=${name}`,
    });
  }
  create(context: number, maximumAge: number): number {
    this.host.retain(context);
    return this.caches.create({ context, maximumAge, retired: [], closed: false });
  }
  get(pointer: number): Texture | undefined {
    return this.textures.get(pointer);
  }
  /** A texture the caller owns, or the reason there is none. */
  async show(
    pointer: number,
    image: number,
    layout: TextureLayout,
  ): Promise<{ texture: number } | number> {
    const { host } = this,
      cache = this.caches.get(pointer);
    if (!cache) return VideoStatus.InvalidArgument;
    await this.ageOut(cache);
    const state = this.images.pixels.share(image, () => this.readBack(image)),
      descriptor = host.zero(ImageTextureWord.Count * WORD_BYTES);
    const set = (word: keyof typeof ImageTextureWord, value: number) =>
      host.write(descriptor + ImageTextureWord[word] * WORD_BYTES, value);
    set("Pixels", layout.address);
    set("BytesPerRow", layout.bytesPerRow);
    set("Width", layout.width);
    set("Height", layout.height);
    set("Format", layout.format);
    set("Type", layout.type);
    set("Image", state);
    const name = await host.graphics(IMAGE_TEXTURE_CALLS.Create, [descriptor]);
    if (!name) {
      host.heap.free(descriptor);
      return VideoStatus.NotOpenGlCompatible;
    }
    const texture: Texture = { name, descriptor, image: host.retain(image), cache },
      others = this.shown.get(image) ?? new Set<Texture>();
    this.shown.set(image, others.add(texture));
    return { texture: this.textures.create(texture) };
  }
  /** Deletes the released textures of a cache. */
  async flush(pointer: number): Promise<void> {
    const cache = this.caches.get(pointer);
    if (cache) await this.remove(cache, () => true);
  }
  private async readBack(image: number): Promise<void> {
    for (const { name } of this.shown.get(image) ?? [])
      await this.host.graphics(IMAGE_TEXTURE_CALLS.Read, [name]);
  }
  /** The texture leaves its buffer at once; its GL name goes when the cache lets it. */
  private async retire(texture: Texture): Promise<void> {
    const { name, descriptor, image, cache } = texture,
      { host } = this,
      others = this.shown.get(image);
    // Apps release a texture they rendered into before they lock the buffer to read it.
    if (this.images.pixels.rendered(image)) await host.graphics(IMAGE_TEXTURE_CALLS.Read, [name]);
    host.write(descriptor + ImageTextureWord.Pixels * WORD_BYTES, 0);
    others?.delete(texture);
    if (!others?.size) this.shown.delete(image);
    cache.retired.push({ name, descriptor, since: this.now() });
    if (cache.closed) await this.remove(cache, () => true);
    await host.release(image);
  }
  private async ageOut(cache: Cache): Promise<void> {
    if (!cache.maximumAge) return;
    const oldest = this.now() - cache.maximumAge * MILLISECONDS;
    await this.remove(cache, ({ since }) => since <= oldest);
  }
  private async remove(cache: Cache, goes: (texture: Retired) => boolean): Promise<void> {
    const { host } = this,
      gone = cache.retired.filter(goes);
    if (!gone.length) return;
    cache.retired = cache.retired.filter((texture) => !gone.includes(texture));
    const names = host.heap.alloc(gone.length * WORD_BYTES);
    gone.forEach(({ name }, index) => host.write(names + index * WORD_BYTES, name));
    await host.graphics("_glDeleteTextures", [gone.length, names]);
    host.heap.free(names);
    for (const { descriptor } of gone) host.heap.free(descriptor);
  }
}
