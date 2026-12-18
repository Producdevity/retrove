import { GlkClass } from "../constants";
import type { GlkHost } from "../host";

/** What GLKTextureInfo reports about a texture. */
export interface TextureFields {
  readonly name: number;
  readonly target: number;
  readonly width: number;
  readonly height: number;
  readonly alphaState: number;
  readonly textureOrigin: number;
  readonly containsMipmaps: boolean;
  readonly mipmapLevelCount: number;
}
const CLASS = GlkClass.TextureInfo;
const SINGLE_LAYER = 1;

const NUMBERS: readonly (readonly [string, (fields: TextureFields) => number])[] = [
  ["name", (f) => f.name],
  ["target", (f) => f.target],
  ["width", (f) => f.width],
  ["height", (f) => f.height],
  ["depth", () => SINGLE_LAYER],
  ["alphaState", (f) => f.alphaState],
  ["textureOrigin", (f) => f.textureOrigin],
  ["containsMipmaps", (f) => Number(f.containsMipmaps)],
  ["mimapLevelCount", (f) => f.mipmapLevelCount],
  ["arrayLength", () => SINGLE_LAYER],
];

/** GLKTextureInfo: an immutable record of a loaded texture. Returns a factory for new ones (owned, +1). */
export function installTextureInfo(host: GlkHost): (fields: TextureFields) => number {
  host.hostClass(CLASS, "NSObject");
  const infos = new Map<number, TextureFields>();
  const fieldsOf = (self: number): TextureFields => {
    const fields = infos.get(self);
    if (!fields) throw new TypeError("GLKTextureInfo was not created by GLKTextureLoader");
    return fields;
  };
  for (const [getter, read] of NUMBERS)
    host.method(CLASS, false, getter, (self) => read(fieldsOf(self)));
  host.method(CLASS, false, "copyWithZone:", (self) => host.retain(self));
  host.method(CLASS, false, "dealloc", (self) => {
    infos.delete(self);
    host.destroy(self);
  });
  return (fields) => {
    const info = host.alloc(host.classNamed(CLASS));
    infos.set(info, fields);
    return info;
  };
}
