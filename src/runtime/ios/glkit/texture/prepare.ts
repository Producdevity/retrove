import { AlphaState, TextureLoaderError, TextureOrigin } from "../constants";
import { GlEnum } from "../gl-constants";
import { TextureLoadError } from "./errors";
import type { LoadOptions } from "./options";
import {
  flipRows,
  grayscalePixels,
  hasTransparency,
  isPowerOfTwo,
  mipmapLevels,
  premultiply,
  stripFaces,
} from "./pixels";
import type { TextureSource } from "./source";

export interface MipLevel {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}
/** A texture ready for upload: pixel layout, the levels of each face and what to report. */
export interface TextureData {
  readonly target: number;
  readonly width: number;
  readonly height: number;
  readonly faces: readonly (readonly MipLevel[])[];
  /** GL compressed format, or 0 for pixel data. */
  readonly compressedFormat: number;
  readonly internalFormat: number;
  readonly format: number;
  readonly type: number;
  readonly alphaState: number;
  readonly origin: number;
  readonly generateMipmaps: boolean;
}
const CUBE_FACES = GlEnum.TextureCubeMapFaces;
const bytesOf = (rgba: Uint8ClampedArray): Uint8Array =>
  new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);

function checkMipmaps(options: LoadOptions, width: number, height: number): void {
  if (options.generateMipmaps && !(isPowerOfTwo(width) && isPowerOfTwo(height)))
    throw new TextureLoadError(
      TextureLoaderError.MipmapUnsupported,
      "OpenGL ES 2.0 mipmaps need power-of-two dimensions",
    );
}
function pixelFormat(options: LoadOptions, gray: boolean) {
  if (options.srgb) {
    if (gray)
      throw new TextureLoadError(
        TextureLoaderError.IncompatibleFormatSRGB,
        "sRGB cannot hold a grayscale alpha texture",
      );
    return { internalFormat: GlEnum.SrgbAlphaExt, format: GlEnum.SrgbAlphaExt };
  }
  const format = gray ? GlEnum.Alpha : GlEnum.Rgba;
  return { internalFormat: format, format };
}
/** The RGBA pixels as they will upload: flipped, premultiplied or reduced to alpha as asked. */
function imagePixels(
  rgba: Uint8Array,
  width: number,
  height: number,
  gray: boolean,
  options: LoadOptions,
) {
  const transparent = hasTransparency(rgba);
  const upright = options.originBottomLeft ? flipRows(rgba, width, height) : rgba;
  if (gray) return { data: grayscalePixels(upright), alphaState: AlphaState.NonPremultiplied };
  if (options.applyPremultiplication && transparent)
    return { data: premultiply(upright), alphaState: AlphaState.Premultiplied };
  return {
    data: upright,
    alphaState: transparent ? AlphaState.NonPremultiplied : AlphaState.None,
  };
}
const originOf = (options: LoadOptions): number =>
  options.originBottomLeft ? TextureOrigin.BottomLeft : TextureOrigin.TopLeft;

export function prepareImage(
  source: Extract<TextureSource, { kind: "image" }>,
  options: LoadOptions,
): TextureData {
  const { width, height } = source.image;
  checkMipmaps(options, width, height);
  const gray = options.grayscaleAsAlpha && source.grayscale;
  const layout = pixelFormat(options, gray);
  const { data, alphaState } = imagePixels(
    bytesOf(source.image.rgba),
    width,
    height,
    gray,
    options,
  );
  return {
    target: GlEnum.Texture2D,
    width,
    height,
    faces: [[{ width, height, data }]],
    compressedFormat: 0,
    ...layout,
    type: GlEnum.UnsignedByte,
    alphaState,
    origin: originOf(options),
    generateMipmaps: options.generateMipmaps,
  };
}
/** A PVR file's levels as stored; its pixels cannot be flipped or, when compressed, premultiplied. */
export function preparePvr(
  source: Extract<TextureSource, { kind: "pvr" }>,
  options: LoadOptions,
): TextureData {
  const { texture } = source;
  const compressed = texture.compressedFormat !== 0;
  if (options.originBottomLeft)
    throw new TextureLoadError(
      TextureLoaderError.ReorientationFailure,
      "A PVR texture cannot be flipped",
    );
  if (options.srgb)
    throw new TextureLoadError(
      TextureLoaderError.IncompatibleFormatSRGB,
      "A PVR texture cannot be loaded as sRGB",
    );
  if (options.applyPremultiplication && texture.hasAlpha && !texture.premultiplied)
    throw new TextureLoadError(
      TextureLoaderError.AlphaPremultiplicationFailure,
      "A PVR texture cannot be premultiplied",
    );
  if (options.generateMipmaps && (compressed || texture.levels.length > 1))
    throw new TextureLoadError(
      TextureLoaderError.MipmapUnsupported,
      "This PVR texture has its own mipmaps or cannot generate them",
    );
  if (options.generateMipmaps) checkMipmaps(options, texture.width, texture.height);
  const alphaState = !texture.hasAlpha
    ? AlphaState.None
    : texture.premultiplied || options.applyPremultiplication
      ? AlphaState.Premultiplied
      : AlphaState.NonPremultiplied;
  return {
    target: GlEnum.Texture2D,
    width: texture.width,
    height: texture.height,
    faces: [texture.levels],
    compressedFormat: texture.compressedFormat,
    internalFormat: texture.format,
    format: texture.format,
    type: texture.type,
    alphaState,
    origin: TextureOrigin.TopLeft,
    generateMipmaps: options.generateMipmaps,
  };
}
export function prepareTexture(source: TextureSource, options: LoadOptions): TextureData {
  return source.kind === "pvr" ? preparePvr(source, options) : prepareImage(source, options);
}
const badCube = (message: string): TextureLoadError =>
  new TextureLoadError(TextureLoaderError.UnsupportedCubeMapDimensions, message);

/** A cube map from six face images, or from one image holding six faces side by side. */
export function prepareCube(sources: readonly TextureSource[], options: LoadOptions): TextureData {
  const images = sources.map((source) => {
    if (source.kind !== "image")
      throw new TextureLoadError(
        TextureLoaderError.UnsupportedTextureTarget,
        "PVR cube maps are not supported",
      );
    return source;
  });
  const [first] = images;
  if (!first)
    throw new TextureLoadError(TextureLoaderError.CubeMapInvalidNumFiles, "No cube faces");
  const gray = options.grayscaleAsAlpha && images.every((image) => image.grayscale);
  const pixels = (image: (typeof images)[number]) => bytesOf(image.image.rgba);
  let side = first.image.width;
  let faces: Uint8Array[];
  if (images.length === 1) {
    const strip = stripFaces(pixels(first), first.image.width, first.image.height, CUBE_FACES);
    if (!strip) throw badCube("A cube map image must be six squares in a row or column");
    side = Math.min(first.image.width, first.image.height);
    faces = strip;
  } else if (images.length === CUBE_FACES) {
    if (images.some(({ image }) => image.width !== side || image.height !== side))
      throw badCube("Cube faces must be square and equal in size");
    faces = images.map(pixels);
  } else
    throw new TextureLoadError(
      TextureLoaderError.CubeMapInvalidNumFiles,
      "A cube map needs six faces",
    );
  checkMipmaps(options, side, side);
  const layout = pixelFormat(options, gray);
  const prepared = faces.map((face) => imagePixels(face, side, side, gray, options));
  return {
    target: GlEnum.TextureCubeMap,
    width: side,
    height: side,
    faces: prepared.map(({ data }) => [{ width: side, height: side, data }]),
    compressedFormat: 0,
    ...layout,
    type: GlEnum.UnsignedByte,
    alphaState: prepared[0]?.alphaState ?? AlphaState.None,
    origin: originOf(options),
    generateMipmaps: options.generateMipmaps,
  };
}
export const levelCount = (data: TextureData): number =>
  data.generateMipmaps ? mipmapLevels(data.width, data.height) : (data.faces[0]?.length ?? 1);
