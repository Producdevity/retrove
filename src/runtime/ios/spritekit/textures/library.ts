import { parsePlist } from "../../../formats/plist";
import { decodeImageFile } from "../../../graphics/core-graphics/encoded-images";
import { imageFile } from "../../uikit/image/files";
import type { SkHost } from "../host";
import { findEntry, parseAtlas, type AtlasEntry } from "./atlas-plist";
import { packedFrame, WHOLE_FRAME, type TextureFrame } from "./frame";
import { missingImage, TexturePixels } from "./pixels";

const ATLAS_FOLDER = ".atlasc";
/** What a texture shows: shared pixels, the part of them it covers and its size in points. */
export interface TextureImage {
  readonly pixels: TexturePixels;
  readonly frame: TextureFrame;
  readonly width: number;
  readonly height: number;
}
export interface Atlas {
  readonly name: string;
  readonly folder: string;
  readonly entries: readonly AtlasEntry[];
}

/** Images and texture atlases from the app bundle, shared between the textures that use them. */
export class TextureLibrary {
  readonly #pixels = new Map<string, TexturePixels>();
  readonly #atlases = new Map<string, Atlas | undefined>();
  #folders: Promise<string[]> | undefined;
  #missing: TexturePixels | undefined;
  constructor(private readonly host: SkHost) {}

  /** An image file, else an image of that name in any atlas, else the missing image. */
  async named(name: string): Promise<TextureImage> {
    return (await this.#file(name)) ?? (await this.#inAnyAtlas(name)) ?? this.missing(name);
  }
  missing(name: string): TextureImage {
    this.host.core.options.diagnostic("warn", "spritekit", "Missing texture image", { name });
    const pixels = (this.#missing ??= TexturePixels.of(missingImage()));
    return { pixels, frame: WHOLE_FRAME, width: pixels.width, height: pixels.height };
  }
  /** Drops a user of the pixels, and the pixels with the last one. */
  release(pixels: TexturePixels): void {
    if (--pixels.users > 0 || pixels === this.#missing) return;
    pixels.dispose();
    for (const [path, cached] of this.#pixels) if (cached === pixels) this.#pixels.delete(path);
  }
  async #file(name: string): Promise<TextureImage | undefined> {
    const { ipa } = this.host.core;
    const file = await imageFile({ ipa, contents: async () => undefined }, name, true);
    if (!file) return undefined;
    const pixels = await this.#load(file.path);
    return {
      pixels,
      frame: WHOLE_FRAME,
      width: pixels.width / file.scale,
      height: pixels.height / file.scale,
    };
  }
  /** Loaded pixels of a bundle file. */
  async #load(path: string): Promise<TexturePixels> {
    let pixels = this.#pixels.get(path);
    if (!pixels) {
      pixels = new TexturePixels(async () => {
        const image = await decodeImageFile(await this.host.core.ipa.read(path));
        if (!image) throw new Error(`SpriteKit cannot decode ${path}`);
        return image;
      });
      this.#pixels.set(path, pixels);
    }
    if (!pixels.width) await pixels.load();
    return pixels;
  }
  async image(atlas: Atlas, entry: AtlasEntry): Promise<TextureImage> {
    const pixels = await this.#load(`${atlas.folder}/${entry.sheet}`);
    const { packed, scale } = entry;
    return {
      pixels,
      frame: packedFrame(packed, pixels.width, pixels.height),
      width: packed.width / scale,
      height: packed.height / scale,
    };
  }
  /** An image of an atlas by their names. */
  async packed(atlasName: string, name: string): Promise<TextureImage> {
    const atlas = await this.atlas(atlasName),
      entry = atlas && findEntry(atlas.entries, name);
    return atlas && entry ? this.image(atlas, entry) : this.missing(name);
  }
  async #inAnyAtlas(name: string): Promise<TextureImage | undefined> {
    for (const folder of await (this.#folders ??= this.#listAtlases())) {
      const atlas = await this.#open(folder);
      const entry = atlas && findEntry(atlas.entries, name);
      if (entry) return this.image(atlas, entry);
    }
    return undefined;
  }
  async #listAtlases(): Promise<string[]> {
    const { host } = this;
    const bundle = await host.object(host.classNamed("NSBundle"), "mainBundle");
    const paths = await host.object(bundle, "pathsForResourcesOfType:inDirectory:", [
      host.string(ATLAS_FOLDER.slice(1)),
      0,
    ]);
    const { bundlePath } = host.core.ipa;
    return host
      .items(paths)
      .map((path) => `${bundlePath}/${host.text(path).replace(/\/$/, "").split("/").at(-1) ?? ""}`);
  }
  /** The compiled atlas of a name, without its extension. */
  atlas(name: string): Promise<Atlas | undefined> {
    const base = name.replace(/\.atlasc?$/, "");
    return this.#open(`${this.host.core.ipa.bundlePath}/${base}${ATLAS_FOLDER}`);
  }
  async #open(folder: string): Promise<Atlas | undefined> {
    if (this.#atlases.has(folder)) return this.#atlases.get(folder);
    const { ipa } = this.host.core;
    const name = folder.slice(folder.lastIndexOf("/") + 1, -ATLAS_FOLDER.length);
    const path = `${folder}/${name}.plist`;
    const atlas = ipa.has(path)
      ? { name, folder, entries: parseAtlas(parsePlist(await ipa.read(path))) }
      : undefined;
    this.#atlases.set(folder, atlas);
    return atlas;
  }
}
