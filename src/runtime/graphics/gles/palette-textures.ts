import type { CompressedLevel } from "./compressed";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { uploadBytes } from "./data";
import { TEXEL_BYTES } from "../gpu-memory";

const PALETTE_FIRST = 0x8b90;
/** Entry layouts in the order of the format enumerants. */
const ENTRIES = [
  { format: Gles.Rgb, type: Gles.UnsignedByte, bytes: 3 },
  { format: Gles.Rgba, type: Gles.UnsignedByte, bytes: 4 },
  { format: Gles.Rgb, type: Gles.UnsignedShort565, bytes: 2 },
  { format: Gles.Rgba, type: Gles.UnsignedShort4444, bytes: 2 },
  { format: Gles.Rgba, type: Gles.UnsignedShort5551, bytes: 2 },
] as const;
const Colors = { FourBit: 16, EightBit: 256 } as const;
const NIBBLE_BITS = 4;
const NIBBLE_MASK = 0xf;
/** The ten formats of OES_compressed_paletted_texture. */
export const PALETTE_FORMATS: readonly number[] = Array.from(
  { length: ENTRIES.length + ENTRIES.length },
  (_, index) => PALETTE_FIRST + index,
);
export const isPaletteFormat = (format: number): boolean => PALETTE_FORMATS.includes(format);

/** The colours that the indices name, row after row without padding. */
function lookUp(
  palette: Uint8Array,
  indices: Uint8Array,
  texels: number,
  bytes: number,
  fourBit: boolean,
): Uint8Array {
  const output = new Uint8Array(texels * bytes);
  for (let texel = 0; texel < texels; texel++) {
    const packed = indices[fourBit ? texel >> 1 : texel] ?? 0,
      // The first texel of a pair is in the high bits.
      index = fourBit ? (packed >> (texel & 1 ? 0 : NIBBLE_BITS)) & NIBBLE_MASK : packed;
    for (let byte = 0; byte < bytes; byte++)
      output[texel * bytes + byte] = palette[index * bytes + byte] ?? 0;
  }
  return output;
}

/** OES_compressed_paletted_texture: a palette and `1 - level` mip levels in one upload. */
export function uploadPalette(host: GlesContext, image: CompressedLevel): void {
  const { target, format, width, height, size, pointer } = image,
    level = image.level | 0,
    index = format - PALETTE_FIRST,
    entry = ENTRIES[index % ENTRIES.length],
    fourBit = index < ENTRIES.length;
  if (level > 0 || !entry) return host.setError(Gles.InvalidValue);
  const paletteBytes = entry.bytes * (fourBit ? Colors.FourBit : Colors.EightBit);
  const levels = Array.from({ length: 1 - level }, (_, mip) => {
    const size = { width: Math.max(1, width >> mip), height: Math.max(1, height >> mip) },
      texels = size.width * size.height;
    return { ...size, texels, bytes: fourBit ? (texels + 1) >> 1 : texels };
  });
  if (size !== levels.reduce((total, { bytes }) => total + bytes, paletteBytes))
    return host.setError(Gles.InvalidValue);
  const data = pointer ? uploadBytes(host.cpu, pointer, size) : new Uint8Array(size),
    palette = data.subarray(0, paletteBytes),
    gl = host.gl();
  let offset = paletteBytes;
  host.textures.ensureObject(target);
  gl.pixelStorei(Gles.UnpackAlignment, 1);
  for (const [mip, { width: w, height: h, texels, bytes }] of levels.entries()) {
    const colors = lookUp(
        palette,
        data.subarray(offset, offset + bytes),
        texels,
        entry.bytes,
        fourBit,
      ),
      pixels = entry.type === Gles.UnsignedByte ? colors : new Uint16Array(colors.buffer);
    gl.texImage2D(target, mip, entry.format, w, h, 0, entry.format, entry.type, pixels);
    host.textures.specified(target, mip, w, h, entry.format);
    host.textureLevel(target, mip, texels * TEXEL_BYTES);
    offset += bytes;
  }
  gl.pixelStorei(Gles.UnpackAlignment, host.unpackAlign);
}
