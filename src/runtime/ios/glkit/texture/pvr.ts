import { GlEnum } from "../gl-constants";

/** One mip level of a PVR file: its dimensions and bytes. */
export interface PvrLevel {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}
export interface PvrTexture {
  readonly width: number;
  readonly height: number;
  /** GL internal format for compressed data, or 0 when the data is uncompressed. */
  readonly compressedFormat: number;
  /** Format and type for uncompressed data. */
  readonly format: number;
  readonly type: number;
  readonly hasAlpha: boolean;
  readonly premultiplied: boolean;
  readonly levels: readonly PvrLevel[];
  readonly faces: number;
}
export class PvrError extends Error {}

const V2_HEADER_BYTES = 52;
const V2_TAG = 0x2152_5650;
const V2_TAG_OFFSET = 44;
const V3_VERSION = 0x0352_5650;
const V3_HEADER_BYTES = 52;
const PVRTC_BLOCK_BYTES = 8;
const PVRTC_MIN_BLOCKS = 2;
const BIT = { Mipmaps: 8, Twiddled: 9, Cubemap: 12, Volume: 14 } as const;
const Pvr2Flag = {
  TypeMask: 0xff,
  Mipmaps: 1 << BIT.Mipmaps,
  Twiddled: 1 << BIT.Twiddled,
  Cubemap: 1 << BIT.Cubemap,
  Volume: 1 << BIT.Volume,
} as const;
const Pvr2Type = {
  Rgba4444: 0x10,
  Rgba5551: 0x11,
  Rgba8888: 0x12,
  Rgb565: 0x13,
  Rgb888: 0x15,
  Pvrtc2: 0x18,
  Pvrtc4: 0x19,
} as const;
const Pvr3Format = { Pvrtc2Rgb: 0, Pvrtc2Rgba: 1, Pvrtc4Rgb: 2, Pvrtc4Rgba: 3 } as const;
const V3_FLAG_PREMULTIPLIED = 2;
/** Byte offsets of the header fields each file version reads. */
const V2 = { DataOffset: 0, Height: 4, Width: 8, Mipmaps: 12, Flags: 16, AlphaMask: 40 } as const;
const V3 = {
  Flags: 4,
  FormatLow: 8,
  FormatHigh: 12,
  Height: 24,
  Width: 28,
  Depth: 32,
  Surfaces: 36,
  Faces: 40,
  Mipmaps: 44,
  MetadataSize: 48,
} as const;
const Bits = { Sixteen: 16, TwentyFour: 24, ThirtyTwo: 32 } as const;
const V3_RGBA8888 = 0x0808_0808_6162_6772n;
const V3_RGB888 = 0x0008_0808_0062_6772n;
const V3_RGB565 = 0x0005_0605_0062_6772n;
const BITS_PER_BYTE = 8;
const TWO_BPP = 2;
const FOUR_BPP = 4;
const PVRTC_WIDTH = { Two: 8, Four: 4 } as const;

interface Layout {
  readonly compressedFormat: number;
  readonly format: number;
  readonly type: number;
  readonly hasAlpha: boolean;
  readonly bitsPerPixel: number;
  readonly pvrtc: boolean;
}
const uncompressed = (format: number, type: number, bits: number, alpha: boolean): Layout => ({
  compressedFormat: 0,
  format,
  type,
  hasAlpha: alpha,
  bitsPerPixel: bits,
  pvrtc: false,
});
const compressed = (compressedFormat: number, bits: number, alpha: boolean): Layout => ({
  compressedFormat,
  format: 0,
  type: 0,
  hasAlpha: alpha,
  bitsPerPixel: bits,
  pvrtc: true,
});
const LAYOUT_V2: ReadonlyMap<number, Layout> = new Map([
  [Pvr2Type.Rgba4444, uncompressed(GlEnum.Rgba, GlEnum.UnsignedShort4444, Bits.Sixteen, true)],
  [Pvr2Type.Rgba5551, uncompressed(GlEnum.Rgba, GlEnum.UnsignedShort5551, Bits.Sixteen, true)],
  [Pvr2Type.Rgba8888, uncompressed(GlEnum.Rgba, GlEnum.UnsignedByte, Bits.ThirtyTwo, true)],
  [Pvr2Type.Rgb565, uncompressed(GlEnum.Rgb, GlEnum.UnsignedShort565, Bits.Sixteen, false)],
  [Pvr2Type.Rgb888, uncompressed(GlEnum.Rgb, GlEnum.UnsignedByte, Bits.TwentyFour, false)],
  [Pvr2Type.Pvrtc2, compressed(GlEnum.PvrtcRgba2, TWO_BPP, true)],
  [Pvr2Type.Pvrtc4, compressed(GlEnum.PvrtcRgba4, FOUR_BPP, true)],
]);

/** Bytes of one level; PVRTC rounds up to whole blocks of at least two. */
function levelBytes(layout: Layout, width: number, height: number): number {
  if (!layout.pvrtc) return Math.ceil((width * height * layout.bitsPerPixel) / BITS_PER_BYTE);
  const wide = layout.bitsPerPixel === TWO_BPP ? PVRTC_WIDTH.Two : PVRTC_WIDTH.Four;
  const blocksWide = Math.max(PVRTC_MIN_BLOCKS, Math.ceil(width / wide)),
    blocksHigh = Math.max(PVRTC_MIN_BLOCKS, Math.ceil(height / FOUR_BPP));
  return blocksWide * blocksHigh * PVRTC_BLOCK_BYTES;
}
function cutLevels(
  layout: Layout,
  bytes: Uint8Array,
  offset: number,
  width: number,
  height: number,
  count: number,
): PvrLevel[] {
  const levels: PvrLevel[] = [];
  let position = offset;
  for (let level = 0; level < count; level++) {
    const w = Math.max(1, width >> level),
      h = Math.max(1, height >> level),
      size = levelBytes(layout, w, h);
    if (position + size > bytes.length) throw new PvrError("PVR data is truncated");
    levels.push({ width: w, height: h, data: bytes.subarray(position, position + size) });
    position += size;
  }
  return levels;
}
function parseV2(bytes: Uint8Array, view: DataView): PvrTexture {
  const height = view.getUint32(V2.Height, true),
    width = view.getUint32(V2.Width, true),
    mipmaps = view.getUint32(V2.Mipmaps, true),
    flags = view.getUint32(V2.Flags, true);
  const layout = LAYOUT_V2.get(flags & Pvr2Flag.TypeMask);
  if (!layout || flags & (Pvr2Flag.Twiddled | Pvr2Flag.Volume))
    throw new PvrError("Unsupported PVR pixel format");
  if (flags & Pvr2Flag.Cubemap) throw new PvrError("PVR cube maps are not supported");
  const count = flags & Pvr2Flag.Mipmaps ? mipmaps + 1 : 1;
  const alpha = layout.hasAlpha && Boolean(view.getUint32(V2.AlphaMask, true));
  const exact = layout.pvrtc
    ? { ...layout, compressedFormat: pvrtcFormat(layout.bitsPerPixel, alpha) }
    : layout;
  return {
    width,
    height,
    compressedFormat: exact.compressedFormat,
    format: exact.format,
    type: exact.type,
    hasAlpha: alpha,
    premultiplied: false,
    levels: cutLevels(exact, bytes, view.getUint32(V2.DataOffset, true), width, height, count),
    faces: 1,
  };
}
const pvrtcFormat = (bits: number, alpha: boolean): number =>
  bits === TWO_BPP
    ? alpha
      ? GlEnum.PvrtcRgba2
      : GlEnum.PvrtcRgb2
    : alpha
      ? GlEnum.PvrtcRgba4
      : GlEnum.PvrtcRgb4;
function layoutV3(view: DataView): Layout {
  const high = view.getUint32(V3.FormatHigh, true);
  if (high === 0) {
    switch (view.getUint32(V3.FormatLow, true)) {
      case Pvr3Format.Pvrtc2Rgb:
        return compressed(GlEnum.PvrtcRgb2, TWO_BPP, false);
      case Pvr3Format.Pvrtc2Rgba:
        return compressed(GlEnum.PvrtcRgba2, TWO_BPP, true);
      case Pvr3Format.Pvrtc4Rgb:
        return compressed(GlEnum.PvrtcRgb4, FOUR_BPP, false);
      case Pvr3Format.Pvrtc4Rgba:
        return compressed(GlEnum.PvrtcRgba4, FOUR_BPP, true);
      default:
        throw new PvrError("Unsupported PVR pixel format");
    }
  }
  const format = view.getBigUint64(V3.FormatLow, true);
  if (format === V3_RGBA8888)
    return uncompressed(GlEnum.Rgba, GlEnum.UnsignedByte, Bits.ThirtyTwo, true);
  if (format === V3_RGB888)
    return uncompressed(GlEnum.Rgb, GlEnum.UnsignedByte, Bits.TwentyFour, false);
  if (format === V3_RGB565)
    return uncompressed(GlEnum.Rgb, GlEnum.UnsignedShort565, Bits.Sixteen, false);
  throw new PvrError("Unsupported PVR pixel format");
}
function parseV3(bytes: Uint8Array, view: DataView): PvrTexture {
  const layout = layoutV3(view);
  const height = view.getUint32(V3.Height, true),
    width = view.getUint32(V3.Width, true),
    surfaces = view.getUint32(V3.Surfaces, true),
    faces = view.getUint32(V3.Faces, true),
    mipmaps = view.getUint32(V3.Mipmaps, true);
  if (view.getUint32(V3.Depth, true) > 1 || surfaces > 1)
    throw new PvrError("PVR arrays are not supported");
  if (faces > 1) throw new PvrError("PVR cube maps are not supported");
  const offset = V3_HEADER_BYTES + view.getUint32(V3.MetadataSize, true);
  return {
    width,
    height,
    compressedFormat: layout.compressedFormat,
    format: layout.format,
    type: layout.type,
    hasAlpha: layout.hasAlpha,
    premultiplied: Boolean(view.getUint32(V3.Flags, true) & V3_FLAG_PREMULTIPLIED),
    levels: cutLevels(layout, bytes, offset, width, height, Math.max(1, mipmaps)),
    faces: 1,
  };
}
export function isPvr(bytes: Uint8Array): boolean {
  if (bytes.length < V2_HEADER_BYTES) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(0, true) === V3_VERSION || view.getUint32(V2_TAG_OFFSET, true) === V2_TAG;
}
/** The texture a PVR v2 or v3 file holds; throws PvrError for formats the loader cannot upload. */
export function parsePvr(bytes: Uint8Array): PvrTexture {
  if (!isPvr(bytes)) throw new PvrError("Not a PVR file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const texture =
    view.getUint32(0, true) === V3_VERSION ? parseV3(bytes, view) : parseV2(bytes, view);
  if (!texture.width || !texture.height) throw new PvrError("PVR has no pixels");
  return texture;
}
