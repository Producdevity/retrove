import { TextureLoaderError } from "../constants";
import type { GlkHost } from "../host";
import { TextureLoadError } from "./errors";
import { prepareCube, prepareTexture, type TextureData } from "./prepare";
import type { LoadOptions } from "./options";
import { decodeTexture, type TextureSource } from "./source";

/** What a GLKTextureLoader call asks to load; each field is a guest object or number as passed. */
export type TextureRequest =
  | { readonly kind: "path"; readonly path: number }
  | { readonly kind: "url"; readonly url: number }
  | {
      readonly kind: "name";
      readonly name: number;
      readonly scale: number;
      readonly bundle: number;
    }
  | { readonly kind: "data"; readonly data: number }
  | { readonly kind: "cgImage"; readonly image: number }
  | { readonly kind: "cubePaths"; readonly paths: number }
  | { readonly kind: "cubePath"; readonly path: number }
  | { readonly kind: "cubeUrl"; readonly url: number };

const RETINA_SCALE = 2;
const RETINA_SUFFIX = "@2x";
const IPHONE_SUFFIX = "~iphone";
const DEFAULT_EXTENSION = ".png";

export function namedCandidates(path: string, scale: number): string[] {
  const dot = path.lastIndexOf("."),
    slash = path.lastIndexOf("/");
  const extension = dot > slash ? path.slice(dot) : DEFAULT_EXTENSION,
    base = dot > slash ? path.slice(0, dot) : path;
  const retina = [
    `${base}${RETINA_SUFFIX}${IPHONE_SUFFIX}${extension}`,
    `${base}${RETINA_SUFFIX}${extension}`,
  ];
  const plain = [`${base}${IPHONE_SUFFIX}${extension}`, `${base}${extension}`];
  return scale >= RETINA_SCALE ? [...retina, ...plain] : [...plain, ...retina];
}
export class TextureRequests {
  constructor(private readonly host: GlkHost) {}

  async #fileBytes(path: number): Promise<Uint8Array> {
    const bytes = path ? await this.host.core.late.files().contents(path) : undefined;
    if (!bytes)
      throw new TextureLoadError(
        TextureLoaderError.FileOrURLNotFound,
        `No file at ${path ? this.host.text(path) : "a nil path"}`,
      );
    return bytes;
  }
  async #urlBytes(url: number): Promise<Uint8Array> {
    if (!url || !(await this.host.boolean(url, "isFileURL")))
      throw new TextureLoadError(
        TextureLoaderError.UnknownPathType,
        "Only file URLs can be loaded",
      );
    return this.#fileBytes(await this.host.object(url, "path"));
  }
  async #namedBytes(name: number, scale: number, bundle: number): Promise<Uint8Array> {
    const { ipa } = this.host.core;
    const root = bundle
      ? this.host.text(await this.host.object(bundle, "bundlePath"))
      : ipa.bundlePath;
    const wanted = this.host.text(name).replace(/^\/+/, "");
    const path = wanted.startsWith(`${root}/`) ? wanted : `${root}/${wanted}`;
    const found = namedCandidates(path, scale).find((candidate) => ipa.has(candidate));
    const bytes = found ? await ipa.read(found) : undefined;
    if (!bytes)
      throw new TextureLoadError(
        TextureLoaderError.FileOrURLNotFound,
        `No texture named ${wanted}`,
      );
    return bytes;
  }
  async #dataSource(data: number): Promise<TextureSource> {
    if (!data) throw new TextureLoadError(TextureLoaderError.InvalidNSData, "The data is nil");
    return decodeTexture(this.host.core.data.contents(data), TextureLoaderError.InvalidNSData);
  }
  async #cgImageSource(image: number): Promise<TextureSource> {
    const pixels = image ? this.host.core.ownership.coreGraphics?.pixels(image) : undefined;
    if (!pixels)
      throw new TextureLoadError(TextureLoaderError.InvalidCGImage, "The CGImage has no pixels");
    return { kind: "image", image: pixels, grayscale: false };
  }
  async #paths(array: number): Promise<TextureSource[]> {
    const count = array ? Number(await this.host.send(array, "count")) : 0;
    const sources: TextureSource[] = [];
    for (let index = 0; index < count; index++) {
      const item = await this.host.object(array, "objectAtIndex:", [index]);
      const isUrl = await this.host.boolean(item, "isKindOfClass:", [
        this.host.classNamed("NSURL"),
      ]);
      sources.push(
        await decodeTexture(isUrl ? await this.#urlBytes(item) : await this.#fileBytes(item)),
      );
    }
    return sources;
  }
  /** Reads and decodes the request, then arranges it for upload. */
  async prepare(request: TextureRequest, options: LoadOptions): Promise<TextureData> {
    switch (request.kind) {
      case "path":
        return prepareTexture(await decodeTexture(await this.#fileBytes(request.path)), options);
      case "url":
        return prepareTexture(await decodeTexture(await this.#urlBytes(request.url)), options);
      case "name":
        return prepareTexture(
          await decodeTexture(await this.#namedBytes(request.name, request.scale, request.bundle)),
          options,
        );
      case "data":
        return prepareTexture(await this.#dataSource(request.data), options);
      case "cgImage":
        return prepareTexture(await this.#cgImageSource(request.image), options);
      case "cubePaths":
        return prepareCube(await this.#paths(request.paths), options);
      case "cubePath":
        return prepareCube([await decodeTexture(await this.#fileBytes(request.path))], options);
      case "cubeUrl":
        return prepareCube([await decodeTexture(await this.#urlBytes(request.url))], options);
    }
  }
}
