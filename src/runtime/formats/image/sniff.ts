import { startsWith } from "./bytes";
import { ImageType, type ImageTypeId } from "./types";

const signature = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));
export const PNG_SIGNATURE = signature("\x89PNG\r\n\x1a\n");
const JPEG = signature("\xff\xd8\xff");
const GIF87 = signature("GIF87a");
const GIF89 = signature("GIF89a");
const BMP = signature("BM");
/** The bytes needed to tell any supported format apart. */
export const SNIFF_BYTES = PNG_SIGNATURE.length;

/** The format a file's leading bytes name, or undefined for anything unsupported. */
export function sniffImageType(bytes: Uint8Array): ImageTypeId | undefined {
  if (startsWith(bytes, PNG_SIGNATURE)) return ImageType.Png;
  if (startsWith(bytes, JPEG)) return ImageType.Jpeg;
  if (startsWith(bytes, GIF87) || startsWith(bytes, GIF89)) return ImageType.Gif;
  if (startsWith(bytes, BMP)) return ImageType.Bmp;
  return undefined;
}
