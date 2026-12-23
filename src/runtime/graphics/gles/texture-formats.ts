import { hasBlit, type GraphicsContext } from "../gl-parameters";
import { Gles } from "./constants";
import type { PixelArray } from "./data";

/** Sized formats of WebGL 2, and the ones that only glTexStorage2DEXT of OpenGL ES 2.0 takes. */
export const Sized = {
  R8: 0x8229,
  Rg8: 0x822b,
  Rgb8: 0x8051,
  Rgba8: 0x8058,
  Rgb565: 0x8d62,
  Rgba4: 0x8056,
  Rgb5A1: 0x8057,
  Bgra8: 0x93a1,
  Srgb8: 0x8c41,
  Srgb8Alpha8: 0x8c43,
  Alpha8: 0x803c,
  Luminance8: 0x8040,
  LuminanceAlpha8: 0x8045,
  Depth16: 0x81a5,
  Depth24: 0x81a6,
  Depth32: 0x81a7,
  Depth24Stencil8: 0x88f0,
  R16F: 0x822d,
  Rg16F: 0x822f,
  Rgb16F: 0x881b,
  Rgba16F: 0x881a,
  Alpha16F: 0x881c,
  Luminance16F: 0x881e,
  LuminanceAlpha16F: 0x881f,
  R32F: 0x822e,
  Rg32F: 0x8230,
  Rgb32F: 0x8815,
  Rgba32F: 0x8814,
  Alpha32F: 0x8816,
  Luminance32F: 0x8818,
  LuminanceAlpha32F: 0x8819,
  Rgb422: 0x8a51,
} as const;

/** How guest pixels change on their way to the driver. */
export type Conversion = "swap" | "expand" | "chroma";
/** What to pass to glTexImage2D for a guest format and type. */
export interface PixelPlan {
  readonly internal: number;
  readonly format: number;
  readonly type: number;
  readonly convert?: Conversion;
}

const LUMINANCE_FORMATS: ReadonlySet<number> = new Set([
  Gles.Alpha,
  Gles.Luminance,
  Gles.LuminanceAlpha,
]);
const HALF_FLOATS = new Map<number, number>([
  [Gles.Rgba, Sized.Rgba16F],
  [Gles.Red, Sized.R16F],
  [Gles.Rg, Sized.Rg16F],
]);
const FLOATS = new Map<number, number>([
  [Gles.Rgba, Sized.Rgba32F],
  [Gles.Rgb, Sized.Rgb32F],
  [Gles.Red, Sized.R32F],
  [Gles.Rg, Sized.Rg32F],
]);
export const isHalfFloat = (type: number): boolean =>
  type === Gles.HalfFloat || type === Gles.HalfFloatOes;

function floatPlan(format: number, half: boolean): PixelPlan | undefined {
  const type = half ? Gles.HalfFloat : Gles.Float,
    sizes = half ? HALF_FLOATS : FLOATS;
  // WebGL 2 has no floating-point luminance or alpha textures, and cannot draw to RGB ones.
  if (LUMINANCE_FORMATS.has(format) || (half && format === Gles.Rgb))
    return {
      internal: half ? Sized.Rgba16F : Sized.Rgba32F,
      format: Gles.Rgba,
      type,
      convert: "expand",
    };
  const internal = sizes.get(format);
  return internal ? { internal, format, type } : undefined;
}

/** Formats that WebGL 2 knows by a sized name only. */
function sizedPlan(format: number, type: number): PixelPlan | undefined {
  if (type === Gles.Float || isHalfFloat(type)) return floatPlan(format, type !== Gles.Float);
  const byte = type === Gles.UnsignedByte;
  switch (format) {
    case Gles.Red:
      return byte ? { internal: Sized.R8, format, type } : undefined;
    case Gles.Rg:
      return byte ? { internal: Sized.Rg8, format, type } : undefined;
    case Gles.Srgb:
      return byte ? { internal: Sized.Srgb8, format: Gles.Rgb, type } : undefined;
    case Gles.SrgbAlpha:
      return byte ? { internal: Sized.Srgb8Alpha8, format: Gles.Rgba, type } : undefined;
    case Gles.DepthComponent:
      if (type === Gles.UnsignedShort) return { internal: Sized.Depth16, format, type };
      return type === Gles.UnsignedInt ? { internal: Sized.Depth24, format, type } : undefined;
    case Gles.DepthStencil:
      return type === Gles.UnsignedInt248
        ? { internal: Sized.Depth24Stencil8, format, type }
        : undefined;
  }
  return { internal: format, format, type };
}

/** The WebGL 1 extension a format or type needs, or an empty string. */
function requiredExtension(format: number, type: number): string {
  if (type === Gles.Float) return "OES_texture_float";
  if (isHalfFloat(type)) return "OES_texture_half_float";
  if (format === Gles.DepthComponent || format === Gles.DepthStencil) return "WEBGL_depth_texture";
  return format === Gles.Srgb || format === Gles.SrgbAlpha ? "EXT_sRGB" : "";
}

/** Whether an immutable texture of the format is stored as RGBA, which GL can also copy from. */
const isStoredAsRgba = (format: number, type: number): boolean =>
  LUMINANCE_FORMATS.has(format) || (format === Gles.Rgb && type === Gles.Float);
/** The plan for texels of a texture that WebGL 2 allocated with texStorage2D. */
export function storedPlan(
  gl: GraphicsContext,
  format: number,
  type: number,
): PixelPlan | undefined {
  const plan = pixelPlan(gl, format, type);
  if (!plan || plan.convert || !isStoredAsRgba(format, type)) return plan;
  const internal =
    type === Gles.Float ? Sized.Rgba32F : isHalfFloat(type) ? Sized.Rgba16F : Sized.Rgba8;
  return { internal, format: Gles.Rgba, type: plan.type, convert: "expand" };
}

/** How the context stores guest pixels, or undefined when it cannot. */
export function pixelPlan(
  gl: GraphicsContext,
  format: number,
  type: number,
): PixelPlan | undefined {
  const { Rgba, UnsignedByte } = Gles;
  if (format === Gles.Bgra)
    return type === UnsignedByte || type === Gles.UnsignedInt8888Reverse
      ? { internal: Rgba, format: Rgba, type: UnsignedByte, convert: "swap" }
      : undefined;
  if (format === Gles.Rgb422)
    return type === Gles.UnsignedShort88 || type === Gles.UnsignedShort88Reverse
      ? { internal: Rgba, format: Rgba, type: UnsignedByte, convert: "chroma" }
      : undefined;
  if (hasBlit(gl)) return sizedPlan(format, type);
  if (format === Gles.Red || format === Gles.Rg) return undefined;
  const extension = requiredExtension(format, type);
  if (extension && !gl.getExtension(extension)) return undefined;
  return { internal: format, format, type };
}

interface StorageFormat {
  /** The unsized format and type of the same texels. */
  readonly format: number;
  readonly type: number;
}
const storage = (format: number, type: number): StorageFormat => ({ format, type });
const { UnsignedByte: Byte, Float, HalfFloatOes: Half } = Gles;
/** The formats of glTexStorage2DEXT, from the tables of EXT_texture_storage. */
export const STORAGE_FORMATS: ReadonlyMap<number, StorageFormat> = new Map([
  [Sized.Rgb565, storage(Gles.Rgb, Gles.UnsignedShort565)],
  [Sized.Rgba4, storage(Gles.Rgba, Gles.UnsignedShort4444)],
  [Sized.Rgb5A1, storage(Gles.Rgba, Gles.UnsignedShort5551)],
  [Sized.Rgb8, storage(Gles.Rgb, Byte)],
  [Sized.Rgba8, storage(Gles.Rgba, Byte)],
  [Sized.Bgra8, storage(Gles.Bgra, Byte)],
  [Sized.Alpha8, storage(Gles.Alpha, Byte)],
  [Sized.Luminance8, storage(Gles.Luminance, Byte)],
  [Sized.LuminanceAlpha8, storage(Gles.LuminanceAlpha, Byte)],
  [Sized.R8, storage(Gles.Red, Byte)],
  [Sized.Rg8, storage(Gles.Rg, Byte)],
  [Sized.Srgb8Alpha8, storage(Gles.SrgbAlpha, Byte)],
  [Sized.Depth16, storage(Gles.DepthComponent, Gles.UnsignedShort)],
  [Sized.Depth24, storage(Gles.DepthComponent, Gles.UnsignedInt)],
  [Sized.Depth32, storage(Gles.DepthComponent, Gles.UnsignedInt)],
  [Sized.Depth24Stencil8, storage(Gles.DepthStencil, Gles.UnsignedInt248)],
  [Sized.Rgba16F, storage(Gles.Rgba, Half)],
  [Sized.Rgb16F, storage(Gles.Rgb, Half)],
  [Sized.R16F, storage(Gles.Red, Half)],
  [Sized.Rg16F, storage(Gles.Rg, Half)],
  [Sized.Alpha16F, storage(Gles.Alpha, Half)],
  [Sized.Luminance16F, storage(Gles.Luminance, Half)],
  [Sized.LuminanceAlpha16F, storage(Gles.LuminanceAlpha, Half)],
  [Sized.Rgba32F, storage(Gles.Rgba, Float)],
  [Sized.Rgb32F, storage(Gles.Rgb, Float)],
  [Sized.R32F, storage(Gles.Red, Float)],
  [Sized.Rg32F, storage(Gles.Rg, Float)],
  [Sized.Alpha32F, storage(Gles.Alpha, Float)],
  [Sized.Luminance32F, storage(Gles.Luminance, Float)],
  [Sized.LuminanceAlpha32F, storage(Gles.LuminanceAlpha, Float)],
  [Sized.Rgb422, storage(Gles.Rgb422, Gles.UnsignedShort88)],
]);

const Channel = { Red: 0, Green: 1, Blue: 2, Alpha: 3, Count: 4 } as const;
const HALF_ONE = 0x3c00;
const OPAQUE = 255;
const BYTE_BITS = 8;
const BYTE_MASK = 0xff;
const aligned = (bytes: number, alignment: number): number =>
  Math.ceil(bytes / alignment) * alignment;

const COMPONENTS = new Map<number, number>([
  [Gles.Alpha, 1],
  [Gles.Luminance, 1],
  [Gles.LuminanceAlpha, Channel.Blue],
  [Gles.Rgb, Channel.Alpha],
]);
const opaque = (data: PixelArray): number =>
  data instanceof Float32Array ? 1 : data instanceof Uint16Array ? HALF_ONE : OPAQUE;
type ExpandedType = new (length: number) => PixelArray;
const arrayLike = (data: PixelArray): ExpandedType =>
  data instanceof Float32Array
    ? Float32Array
    : data instanceof Uint16Array
      ? Uint16Array
      : Uint8Array;

/** Luminance, alpha or RGB texels as RGBA ones, in rows of the same alignment. */
export function expandToRgba(
  data: PixelArray,
  [width, height]: readonly [number, number],
  format: number,
  alignment: number,
): PixelArray {
  const components = COMPONENTS.get(format) ?? 1,
    elements = (count: number) =>
      aligned(count * data.BYTES_PER_ELEMENT, alignment) / data.BYTES_PER_ELEMENT,
    stride = elements(width * components),
    outputStride = elements(width * Channel.Count),
    output = new (arrayLike(data))(outputStride * height),
    one = opaque(data),
    color = format === Gles.Rgb,
    withAlpha = format === Gles.Alpha || format === Gles.LuminanceAlpha;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const source = y * stride + x * components,
        target = y * outputStride + x * Channel.Count;
      if (format !== Gles.Alpha)
        for (let channel = 0; channel < Channel.Alpha; channel++)
          output[target + channel] = data[source + (color ? channel : 0)] ?? 0;
      output[target + Channel.Alpha] = withAlpha ? (data[source + components - 1] ?? 0) : one;
    }
  return output;
}

/** APPLE_rgb_422: pairs of texels share Cr, read as red, and Cb, read as blue; Y is green. */
export function expandChroma(
  data: PixelArray,
  [width, height]: readonly [number, number],
  type: number,
  alignment: number,
): Uint8Array {
  const words =
      aligned(width * Uint16Array.BYTES_PER_ELEMENT, alignment) / Uint16Array.BYTES_PER_ELEMENT,
    stride = aligned(width * Channel.Count, alignment),
    output = new Uint8Array(stride * height),
    lumaShift = type === Gles.UnsignedShort88 ? BYTE_BITS : 0,
    chromaShift = BYTE_BITS - lumaShift;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const target = y * stride + x * Channel.Count,
        pair = y * words + (x & ~1);
      const byte = (index: number, shift: number) => ((data[index] ?? 0) >> shift) & BYTE_MASK;
      output[target + Channel.Red] = byte(pair + 1, chromaShift);
      output[target + Channel.Green] = byte(y * words + x, lumaShift);
      output[target + Channel.Blue] = byte(pair, chromaShift);
      output[target + Channel.Alpha] = OPAQUE;
    }
  return output;
}
