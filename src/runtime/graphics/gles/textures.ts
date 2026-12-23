import { words7, words8 } from "./arguments";
import { installCompressed } from "./compressed";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { pixels, swapRedBlue } from "./pixels";
import { installTextureStorage } from "./texture-storage";
import { installTextureUploads } from "./texture-uploads";
import { TEXEL_BYTES } from "../gpu-memory";

const PIXEL_CHANNELS = 4;
const PACKED_BYTES = 2;
interface ChannelBits {
  readonly color: number;
  readonly alpha: number;
}
/** Bits of a channel in the reversed packed BGRA types, from blue in the lowest bits up. */
const PACKED_WIDTHS = new Map<number, ChannelBits>([
  [Gles.UnsignedShort4444Reverse, { color: 4, alpha: 4 }],
  [Gles.UnsignedShort1555Reverse, { color: 5, alpha: 1 }],
]);
const BYTE_BITS = 8;
const Channel = { Red: 0, Green: 1, Blue: 2, Alpha: 3 } as const;

function packReversed(
  data: Uint8Array,
  [width, height]: readonly [number, number],
  { color, alpha }: ChannelBits,
  alignment: number,
): Uint8Array {
  const stride = Math.ceil((width * PIXEL_CHANNELS) / alignment) * alignment,
    row = Math.ceil((width * PACKED_BYTES) / alignment) * alignment,
    output = new Uint8Array(height ? (height - 1) * row + width * PACKED_BYTES : 0),
    view = new DataView(output.buffer);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const pixel = y * stride + x * PIXEL_CHANNELS,
        channel = (index: number, bits: number) => (data[pixel + index] ?? 0) >> (BYTE_BITS - bits);
      view.setUint16(
        y * row + x * PACKED_BYTES,
        channel(Channel.Blue, color) |
          (channel(Channel.Green, color) << color) |
          (channel(Channel.Red, color) << (color + color)) |
          (channel(Channel.Alpha, alpha) << (color * Channel.Alpha)),
        true,
      );
    }
  return output;
}

/** glReadPixels, with the BGRA orders of EXT_read_format_bgra that WebGL lacks. */
function installReadback(host: GlesContext): void {
  host.bind("ReadPixels", (a) => {
    const [x, y, width, height, format, type, pointer] = words7(a);
    const packed = format === Gles.Bgra ? PACKED_WIDTHS.get(type) : undefined,
      bgra = format === Gles.Bgra;
    if (bgra && !packed && type !== Gles.UnsignedByte) return host.setError(Gles.InvalidEnum);
    const readFormat = bgra ? Gles.Rgba : format,
      readType = bgra ? Gles.UnsignedByte : type;
    const data = pixels(host, [width, height], readFormat, readType, host.packAlign);
    host.gl().readPixels(x, y, width, height, readFormat, readType, data);
    let bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (packed) bytes = packReversed(bytes, [width, height], packed, host.packAlign);
    else if (bgra) swapRedBlue(bytes, width, height, host.packAlign);
    host.cpu.write(pointer, bytes);
    return undefined;
  });
}

function installCopies(host: GlesContext): void {
  host.bind("CopyTexImage2D", (a) => {
    const [target, level, format, x, y, width, height, border] = words8(a);
    if (host.textures.bound(target).immutableLevels) return host.setError(Gles.InvalidOperation);
    host.textures.ensureObject(target);
    host.gl().copyTexImage2D(target, level, format, x, y, width, height, border);
    host.textures.specified(target, level, width, height, format);
    host.textures.baseChanged(target, level);
    host.textureLevel(target, level, width * height * TEXEL_BYTES);
    return undefined;
  });
  host.bind("CopyTexSubImage2D", (a) => {
    const [target, level, xOffset, yOffset, x, y, width, height] = words8(a);
    host.gl().copyTexSubImage2D(target, level, xOffset, yOffset, x, y, width, height);
    host.textures.baseChanged(target, level);
  });
  host.bind("GenerateMipmap", (a) => {
    host.gl().generateMipmap(a(0));
    host.textures.mipmapped(a(0));
  });
}

/** Texture uploads, storage, readback and copies. */
export function installTextures(host: GlesContext): void {
  installTextureUploads(host);
  installTextureStorage(host);
  installReadback(host);
  installCopies(host);
  installCompressed(host);
}
