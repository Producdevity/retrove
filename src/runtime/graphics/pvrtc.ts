import createDecoder, { type TextureDecoder } from "../../../web/vendor/texture2ddecoder.mjs";

interface PvrtcLayout {
  readonly twoBit: boolean;
  /** The texture has no alpha channel, whatever the blocks encode. */
  readonly opaque: boolean;
  readonly srgb: boolean;
}
const layout = (twoBit: boolean, opaque: boolean, srgb: boolean): PvrtcLayout => ({
  twoBit,
  opaque,
  srgb,
});
const Format = {
  Rgb4: 0x8c00,
  Rgb2: 0x8c01,
  Rgba4: 0x8c02,
  Rgba2: 0x8c03,
  Srgb2: 0x8a54,
  Srgb4: 0x8a55,
  SrgbAlpha2: 0x8a56,
  SrgbAlpha4: 0x8a57,
} as const;
/** The PVRTC1 formats of IMG_texture_compression_pvrtc and EXT_pvrtc_sRGB. */
export const PVRTC_LAYOUTS: ReadonlyMap<number, PvrtcLayout> = new Map([
  [Format.Rgb4, layout(false, true, false)],
  [Format.Rgb2, layout(true, true, false)],
  [Format.Rgba4, layout(false, false, false)],
  [Format.Rgba2, layout(true, false, false)],
  [Format.Srgb2, layout(true, true, true)],
  [Format.Srgb4, layout(false, true, true)],
  [Format.SrgbAlpha2, layout(true, false, true)],
  [Format.SrgbAlpha4, layout(false, false, true)],
]);

const MAX_DIMENSION = 8192;
const MAX_PIXELS = 16_777_216;
const MIN_WIDTH_TWO_BIT = 16;
const MIN_BLOCK = 8;
const RGBA_BYTES = 4;
const OPAQUE = 255;
const PixelsPerByte = { TwoBit: 4, FourBit: 2 } as const;
const Rgba = { Red: 0, Green: 1, Blue: 2, Alpha: 3 } as const;
const Bgra = { Blue: 0, Green: 1, Red: 2, Alpha: 3 } as const;
let loading: Promise<TextureDecoder> | undefined;
let loaded: TextureDecoder | undefined;
const powerOfTwo = (value: number) => (value & (value - 1)) === 0;

/** The decoder, at once when an earlier texture already loaded it. */
export function pvrtcDecoder(): TextureDecoder | Promise<TextureDecoder> {
  if (loaded) return loaded;
  loading ??= createDecoder();
  return loading.then((decoder) => (loaded = decoder));
}

export function validPvrtcSize(width: number, height: number): boolean {
  return (
    width > 0 &&
    height > 0 &&
    width <= MAX_DIMENSION &&
    height <= MAX_DIMENSION &&
    width * height <= MAX_PIXELS &&
    powerOfTwo(width) &&
    powerOfTwo(height)
  );
}

// PVRTC1 padding applies independently at each mip, down to a 2x2 block footprint.
const padded = (twoBit: boolean, width: number, height: number): [number, number] => [
  Math.max(width, twoBit ? MIN_WIDTH_TWO_BIT : MIN_BLOCK),
  Math.max(height, MIN_BLOCK),
];
/** The bytes that one level of these dimensions takes. */
export function pvrtcBytes(format: number, width: number, height: number): number {
  const twoBit = PVRTC_LAYOUTS.get(format)?.twoBit ?? false,
    [paddedWidth, paddedHeight] = padded(twoBit, width, height);
  return (paddedWidth * paddedHeight) / (twoBit ? PixelsPerByte.TwoBit : PixelsPerByte.FourBit);
}

/** One level as tightly packed RGBA. */
export function decodeLevel(
  decoder: TextureDecoder,
  format: number,
  [width, height]: readonly [number, number],
  data: Uint8Array,
): Uint8Array {
  const { twoBit, opaque } = PVRTC_LAYOUTS.get(format) ?? layout(false, false, false),
    [paddedWidth, paddedHeight] = padded(twoBit, width, height);
  const bgra = decoder.decode_pvrtc(data, paddedWidth, paddedHeight, twoBit);
  if (bgra?.length !== paddedWidth * paddedHeight * RGBA_BYTES)
    throw Error("Could not decode PVRTC1 texture");
  const output = new Uint8Array(width * height * RGBA_BYTES);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const source = (y * paddedWidth + x) * RGBA_BYTES,
        target = (y * width + x) * RGBA_BYTES;
      output[target + Rgba.Red] = bgra[source + Bgra.Red] ?? 0;
      output[target + Rgba.Green] = bgra[source + Bgra.Green] ?? 0;
      output[target + Rgba.Blue] = bgra[source + Bgra.Blue] ?? 0;
      output[target + Rgba.Alpha] = opaque ? OPAQUE : (bgra[source + Bgra.Alpha] ?? 0);
    }
  return output;
}

export async function decodePVRTC(
  format: number,
  width: number,
  height: number,
  data: Uint8Array,
): Promise<Uint8Array> {
  if (!validPvrtcSize(width, height)) throw Error(`Invalid PVRTC1 dimensions ${width}x${height}`);
  if (data.byteLength !== pvrtcBytes(format, width, height))
    throw Error("Incorrect PVRTC1 mip size");
  return decodeLevel(await pvrtcDecoder(), format, [width, height], data);
}
