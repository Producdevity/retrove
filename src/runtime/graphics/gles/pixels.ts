import { Gles, MAX_GUEST_BYTES } from "./constants";
import type { GlesContext } from "./context";
import { uploadBuffer, type PixelArray, type PixelType } from "./data";

const HEX_RADIX = 16;
const Size = { Byte: 1, Short: 2, Word: 4 } as const;
const TYPE_BYTES = new Map<number, number>([
  [Gles.Byte, Size.Byte],
  [Gles.UnsignedByte, Size.Byte],
  [Gles.Short, Size.Short],
  [Gles.UnsignedShort, Size.Short],
  [Gles.UnsignedInt, Size.Word],
  [Gles.Float, Size.Word],
  [Gles.HalfFloat, Size.Short],
  [Gles.HalfFloatOes, Size.Short],
  [Gles.UnsignedInt8888Reverse, Size.Byte],
]);
const Channels = { One: 1, Two: 2, Three: 3, Four: 4 } as const;
const COMPONENTS = new Map<number, number>([
  [Gles.Alpha, Channels.One],
  [Gles.Luminance, Channels.One],
  [Gles.LuminanceAlpha, Channels.Two],
  [Gles.Rgb, Channels.Three],
  [Gles.Rgba, Channels.Four],
  [Gles.Bgra, Channels.Four],
  [Gles.DepthComponent, Channels.One],
  [Gles.DepthStencil, Channels.One],
  [Gles.Red, Channels.One],
  [Gles.Rg, Channels.Two],
  [Gles.Srgb, Channels.Three],
  [Gles.SrgbAlpha, Channels.Four],
  [Gles.Rgb422, Channels.One],
]);
/** Types that hold a whole pixel in one element. */
const PACKED_TYPES = new Map<number, number>([
  [Gles.UnsignedShort565, Size.Short],
  [Gles.UnsignedShort4444, Size.Short],
  [Gles.UnsignedShort5551, Size.Short],
  [Gles.UnsignedShort88, Size.Short],
  [Gles.UnsignedShort88Reverse, Size.Short],
  [Gles.UnsignedInt248, Size.Word],
]);

function elementType(type: number, width: number): PixelType {
  if (type === Gles.Float) return Float32Array;
  if (width === Size.Word) return Uint32Array;
  return width === Size.Short ? Uint16Array : Uint8Array;
}

/** A pixel array sized for a w x h block, or the guest's pixels at `pointer` for `read` to copy or view. */
export function pixels(
  host: GlesContext,
  size: readonly [number, number],
  format: number,
  type: number,
  alignment: number,
  pointer?: number,
  read = uploadBuffer,
): PixelArray {
  const [w, h] = size;
  const components = COMPONENTS.get(format);
  const packed = PACKED_TYPES.get(type);
  const width = packed ?? TYPE_BYTES.get(type);
  if (!components || !width)
    throw new Error(
      "Unsupported GLES pixel format/type: 0x" +
        format.toString(HEX_RADIX) +
        "/0x" +
        type.toString(HEX_RADIX),
    );
  const row = w * width * (packed ? 1 : components);
  const bytes = h ? (h - 1) * Math.ceil(row / alignment) * alignment + row : 0;
  const Type = elementType(type, width);
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_GUEST_BYTES)
    throw new Error("Invalid GLES pixel data length");
  return pointer === undefined ? new Type(bytes / width) : read(host.cpu, pointer, bytes, Type);
}

export function swapRedBlue(
  data: PixelArray,
  width: number,
  height: number,
  alignment: number,
): void {
  const stride = Math.ceil((width * Size.Word) / alignment) * alignment;
  for (let y = 0; y < height; y++)
    for (let i = y * stride; i < y * stride + width * Size.Word; i += Size.Word) {
      const blue = data[i] ?? 0;
      data[i] = data[i + Size.Short] ?? 0;
      data[i + Size.Short] = blue;
    }
}
