import { RenderingAPI } from "../fixed-function/host";
import { TEXEL_BYTES } from "../gpu-memory";
import type { TextureDecoder } from "../../../../web/vendor/texture2ddecoder.mjs";
import { decodeLevel, pvrtcBytes, pvrtcDecoder, PVRTC_LAYOUTS, validPvrtcSize } from "../pvrtc";
import { words8, words9 } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { sourceBytes, uploadBytes } from "./data";
import { pvrtcSupported } from "./extensions";
import { texturePart } from "../gpu-memory";
import { isPaletteFormat, uploadPalette } from "./palette-textures";
import { planFor } from "./texture-uploads";
import type { TextureRecord } from "./texture-state";

const HEX_RADIX = 16;
const UNPACK_BYTE_ALIGNMENT = 1;

/** A whole compressed level. */
export interface CompressedLevel {
  readonly target: number;
  readonly level: number;
  readonly format: number;
  readonly width: number;
  readonly height: number;
  readonly size: number;
  /** Guest data, or zero to leave the level's contents undefined. */
  readonly pointer: number;
}

/** Runs `use` with the driver reading tightly packed rows. */
export function tightlyPacked(host: GlesContext, use: () => void): void {
  host.gl().pixelStorei(Gles.UnpackAlignment, UNPACK_BYTE_ALIGNMENT);
  try {
    use();
  } finally {
    host.gl().pixelStorei(Gles.UnpackAlignment, host.unpackAlign);
  }
}

/**
 * Whether the driver takes a PVRTC texture whose first level has this size. Apple's GPUs want
 * square ones and WebGL has no sRGB ones, so the host decodes those.
 */
export const takesPvrtc = (
  host: GlesContext,
  format: number,
  width: number,
  height: number,
): boolean =>
  PVRTC_LAYOUTS.get(format)?.srgb === false &&
  width === height &&
  validPvrtcSize(width, height) &&
  pvrtcSupported(host.gl());

/** Whether the driver takes the level as PVRTC; every level follows the first. */
function isNative(host: GlesContext, record: TextureRecord, image: CompressedLevel): boolean {
  if (PVRTC_LAYOUTS.get(image.format)?.srgb) return false;
  if (record.immutableLevels || (image.level > 0 && record.levels.has(0))) return !record.decoded;
  return takesPvrtc(host, image.format, image.width, image.height);
}

function uploadDecoded(host: GlesContext, image: CompressedLevel, rgba: Uint8Array | null): void {
  const { target, level, format, width, height } = image,
    { srgb, opaque } = PVRTC_LAYOUTS.get(format) ?? { srgb: false, opaque: false },
    record = host.textures.bound(target),
    plan = planFor(host, record, srgb ? Gles.SrgbAlpha : Gles.Rgba, Gles.UnsignedByte);
  if (!plan) return;
  const gl = host.gl();
  tightlyPacked(host, () => {
    if (record.immutableLevels)
      gl.texSubImage2D(target, level, 0, 0, width, height, plan.format, plan.type, rgba);
    else
      gl.texImage2D(target, level, plan.internal, width, height, 0, plan.format, plan.type, rgba);
  });
  if (!record.immutableLevels)
    host.textures.specified(target, level, width, height, opaque ? Gles.Rgb : Gles.Rgba);
  if (level === 0) record.decoded = true;
  host.textureLevel(target, level, width * height * TEXEL_BYTES);
}

function uploadNative(host: GlesContext, image: CompressedLevel, sub: boolean): void {
  const { target, level, format, width, height, size, pointer } = image,
    { blocks } = host.textures.bound(target),
    read = blocks ? sourceBytes : uploadBytes,
    data = pointer ? read(host.cpu, pointer, size) : new Uint8Array(size),
    gl = host.gl();
  if (sub) {
    blocks?.set(texturePart(target, level), data);
    gl.compressedTexSubImage2D(target, level, 0, 0, width, height, format, data);
    return;
  }
  gl.compressedTexImage2D(target, level, format, width, height, 0, data);
  const base = PVRTC_LAYOUTS.get(format)?.opaque ? Gles.Rgb : Gles.Rgba;
  host.textures.specified(target, level, width, height, base);
  if (level === 0) host.textures.bound(target).decoded = false;
  host.textureLevel(target, level, size);
}

/** Uploads a PVRTC level; a promise only while the decoder loads. */
function uploadPvrtc(
  host: GlesContext,
  image: CompressedLevel,
  sub: boolean,
): undefined | Promise<undefined> {
  const { target, format, width, height, size, pointer } = image;
  host.textures.ensureObject(target);
  if (isNative(host, host.textures.bound(target), image)) {
    uploadNative(host, image, sub);
    return undefined;
  }
  if (!pointer) {
    uploadDecoded(host, image, null);
    return undefined;
  }
  // While the decoder loads, other guest threads may reuse the memory, bind or delete textures.
  const data = sourceBytes(host.cpu, pointer, size),
    record = host.textures.bound(target),
    name = host.textures.name(target),
    upload = (decoder: TextureDecoder) =>
      uploadDecoded(host, image, decodeLevel(decoder, format, [width, height], data));
  const decoder = pvrtcDecoder();
  if (!(decoder instanceof Promise)) {
    upload(decoder);
    return undefined;
  }
  return decoder.then((loaded) => {
    if (!name || host.textures.find(name) === record)
      host.textures.withBound(target, name, () => upload(loaded));
    return undefined;
  });
}

function unsupported(host: GlesContext, format: number): undefined {
  host.setError(Gles.InvalidEnum);
  host.diagnostic?.("warn", "graphics", "Compressed texture format is not supported", {
    format: format.toString(HEX_RADIX),
  });
  return undefined;
}

/** Formats the emulated GPU lacks, which a guest can only use where the browser has them. */
function hasForeignFormat(host: GlesContext, format: number): boolean {
  if (format >= Gles.S3tcFirst && format <= Gles.S3tcLast)
    return Boolean(host.gl().getExtension("WEBGL_compressed_texture_s3tc"));
  return format === Gles.Etc1 && Boolean(host.gl().getExtension("WEBGL_compressed_texture_etc1"));
}

function compressedImage(host: GlesContext, a: (n: number) => number): unknown {
  const [target, level, format, width, height, border, size, pointer] = words8(a);
  if (host.textures.bound(target).immutableLevels) return host.setError(Gles.InvalidOperation);
  const image = { target, level, format, width, height, size, pointer };
  if (isPaletteFormat(format) && host.currentAPI() === RenderingAPI.OpenGLES1)
    return border ? host.setError(Gles.InvalidOperation) : uploadPalette(host, image);
  if (PVRTC_LAYOUTS.has(format)) {
    if (border || !validPvrtcSize(width, height) || size !== pvrtcBytes(format, width, height))
      return host.setError(Gles.InvalidValue);
    return uploadPvrtc(host, image, false);
  }
  if (!hasForeignFormat(host, format)) return unsupported(host, format);
  host.textures.ensureObject(target);
  uploadNative(host, image, false);
  return undefined;
}

function compressedSub(host: GlesContext, a: (n: number) => number): unknown {
  const [target, level, xOffset, yOffset, width, height, format, size, pointer] = words9(a);
  if (PVRTC_LAYOUTS.has(format)) {
    const record = host.textures.bound(target),
      whole =
        !xOffset &&
        !yOffset &&
        record.levels.has(level) &&
        width === Math.max(1, record.width >> level) &&
        height === Math.max(1, record.height >> level);
    if (!whole || (record.storage && record.storage !== format))
      return host.setError(Gles.InvalidOperation);
    if (size !== pvrtcBytes(format, width, height)) return host.setError(Gles.InvalidValue);
    return uploadPvrtc(host, { target, level, format, width, height, size, pointer }, true);
  }
  if (!hasForeignFormat(host, format)) return unsupported(host, format);
  host
    .gl()
    .compressedTexSubImage2D(
      target,
      level,
      xOffset,
      yOffset,
      width,
      height,
      format,
      uploadBytes(host.cpu, pointer, size),
    );
  return undefined;
}

/** Compressed uploads; PVRTC is decoded on the host where the driver cannot take it. */
export function installCompressed(host: GlesContext): void {
  host.bind("CompressedTexImage2D", (a) => compressedImage(host, a));
  host.bind("CompressedTexSubImage2D", (a) => compressedSub(host, a));
}
