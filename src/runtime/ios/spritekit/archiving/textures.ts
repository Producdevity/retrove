import { SkClass } from "../constants";
import type { SkHost } from "../host";
import type { Box } from "../nodes/node-state";
import { pixelImage } from "../textures/bindings";
import type { TextureImage } from "../textures/library";
import { TexturePixels } from "../textures/pixels";
import { cutImage, type TextureOrigin, type TextureStore } from "../textures/store";
import { SkCoder } from "./coder";
import type { Fields } from "./fields";

const CLASS = SkClass.Texture;
const BOX_NUMBERS = 4;
const UNIT_BOX: Readonly<Box> = [0, 0, 1, 1];
const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const number = (value: unknown) => (typeof value === "number" ? value : 0);
function box(value: unknown): Box | undefined {
  if (!Array.isArray(value) || value.length !== BOX_NUMBERS) return undefined;
  const [x, y, width, height] = value.map(number);
  return [x ?? 0, y ?? 0, width ?? 0, height ?? 0];
}

/** Archives textures by the name of their image, and those without one as pixels. */
export function installTextureCoding(host: SkHost, textures: TextureStore): void {
  const { library } = textures;
  host.method(CLASS, false, "encodeWithCoder:", async (self, args) => {
    const texture = textures.of(self),
      coder = new SkCoder(host, args(0)),
      { origin, filtering, mipmaps } = texture;
    const fields: Fields = { ...origin, filtering, mipmaps };
    if (origin.name !== undefined) return coder.setFields(fields);
    const { pixels } = await textures.load(texture),
      whole = await textures.load(texture.original ?? texture);
    const { width, height, rgba } = await pixels.load();
    const scale = width / whole.width,
      { premultiplied } = pixels;
    await coder.setFields({ ...fields, width, height, scale, premultiplied });
    const bytes = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
    const data = host.autorelease(host.core.data.archivedData(bytes));
    return coder.setObject("retrove.pixels", data);
  });
  /** How to find or make the whole image an archive describes. */
  const imageOf = async (coder: SkCoder, { atlas, name }: TextureOrigin, fields: Fields) => {
    if (name !== undefined)
      return () => (atlas === undefined ? library.named(name) : library.packed(atlas, name));
    const data = await coder.object("retrove.pixels");
    const bytes = host.core.memory.bytes(
      await host.object(data, "bytes"),
      await host.object(data, "length"),
    );
    const { width, height, scale, premultiplied } = fields;
    const image = {
      width: number(width),
      height: number(height),
      rgba: new Uint8ClampedArray(bytes),
    };
    const pixels = TexturePixels.of(image, premultiplied === true);
    return async (): Promise<TextureImage> => pixelImage(pixels, number(scale) || 1);
  };
  /** Reads the keys SpriteKit itself uses, which name the image instead of holding it. */
  const decodeXcode = async (self: number, coder: SkCoder) => {
    const image = await coder.text("_imgName"),
      atlas = (await coder.text("_originalAtlasName")) || undefined;
    const name = atlas === undefined ? image : (await coder.text("_subTextureName")) || image;
    if (!name) throw new Error("An SKTexture in an .sks file has no image name");
    const area = await coder.rect("_textRect");
    const part = area?.some((value, index) => value !== UNIT_BOX[index]) ? area : undefined;
    // The bundle's own atlas says where an image of an atlas lies.
    const rect = atlas === undefined ? part : undefined;
    const origin = { atlas, name, rect },
      whole = await imageOf(coder, origin, {});
    const resolve = rect ? async () => cutImage(await whole(), rect) : whole;
    const texture = textures.attach(self, resolve, origin);
    texture.filtering = (await coder.number("_filteringMode")) ?? texture.filtering;
  };
  host.method(CLASS, false, "initWithCoder:", async (self, args) => {
    const coder = new SkCoder(host, args(0));
    if (!(await coder.native())) {
      await decodeXcode(self, coder);
      return self;
    }
    const fields = await coder.fields(CLASS);
    const rect = box(fields["rect"]);
    const origin = { atlas: text(fields["atlas"]), name: text(fields["name"]), rect };
    const whole = await imageOf(coder, origin, fields);
    const resolve = rect ? async () => cutImage(await whole(), rect) : whole;
    const texture = textures.attach(self, resolve, origin);
    texture.filtering = number(fields["filtering"]);
    texture.mipmaps = fields["mipmaps"] === true;
    return self;
  });
}
