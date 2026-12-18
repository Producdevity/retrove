import { decodeImageFile } from "../../../graphics/core-graphics/encoded-images";
import { TextureLoaderError } from "../constants";
import { TextureLoadError, type LoaderErrorCode } from "./errors";
import { isPvr, parsePvr, PvrError, type PvrTexture } from "./pvr";

/** Non-premultiplied RGBA pixels. */
export interface SourceImage {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}
/** What a texture is made of before it reaches OpenGL. */
export type TextureSource =
  | { readonly kind: "image"; readonly image: SourceImage; readonly grayscale: boolean }
  | { readonly kind: "pvr"; readonly texture: PvrTexture };

const signature = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));
const PNG_SIGNATURE = signature("\x89PNG");
const PNG_COLOR_TYPE_OFFSET = 25;
const PngColor = { Gray: 0, GrayAlpha: 4 } as const;
const JPEG_START = signature("\xff\xd8");
const JPEG_MARKER = 0xff;
const JPEG_LENGTH_OFFSET = 2;
const BYTE_BITS = 8;
const JPEG_SEGMENT_HEADER = 4;
const JPEG_COMPONENT_OFFSET = 9;
const BASELINE_SOF = 0xc0;
const SOF_RANGE_END = 0xcf;
/** DHT, JPG and DAC fall inside the SOF range but are not frame headers. */
const DHT = 0xc4;
const JPG = 0xc8;
const DAC = 0xcc;
const NOT_SOF = new Set([DHT, JPG, DAC]);
const startsWith = (bytes: Uint8Array, prefix: readonly number[]): boolean =>
  prefix.every((value, index) => bytes[index] === value);

function jpegComponents(bytes: Uint8Array): number {
  let at = JPEG_START.length;
  while (at + JPEG_SEGMENT_HEADER < bytes.length && bytes[at] === JPEG_MARKER) {
    const marker = bytes[at + 1] ?? 0;
    if (marker >= BASELINE_SOF && marker <= SOF_RANGE_END && !NOT_SOF.has(marker))
      return bytes[at + JPEG_COMPONENT_OFFSET] ?? 0;
    at +=
      JPEG_LENGTH_OFFSET +
      (((bytes[at + JPEG_LENGTH_OFFSET] ?? 0) << BYTE_BITS) |
        (bytes[at + JPEG_LENGTH_OFFSET + 1] ?? 0));
  }
  return 0;
}
/** Whether the file stores a single gray channel, which GrayscaleAsAlpha turns into alpha. */
export function isGrayscaleFile(bytes: Uint8Array): boolean {
  if (startsWith(bytes, PNG_SIGNATURE)) {
    const type = bytes[PNG_COLOR_TYPE_OFFSET];
    return type === PngColor.Gray || type === PngColor.GrayAlpha;
  }
  return startsWith(bytes, JPEG_START) && jpegComponents(bytes) === 1;
}
/** A PVR or PNG/JPEG file's contents; `corrupt` is the code for bytes that are neither. */
export async function decodeTexture(
  bytes: Uint8Array,
  corrupt: LoaderErrorCode = TextureLoaderError.UnknownFileType,
): Promise<TextureSource> {
  if (isPvr(bytes)) {
    try {
      return { kind: "pvr", texture: parsePvr(bytes) };
    } catch (error) {
      if (error instanceof PvrError)
        throw new TextureLoadError(TextureLoaderError.UnsupportedPVRFormat, error.message);
      throw error;
    }
  }
  const image = await decodeImageFile(bytes);
  if (!image) throw new TextureLoadError(corrupt, "The file is not a supported texture image");
  return { kind: "image", image, grayscale: isGrayscaleFile(bytes) };
}
