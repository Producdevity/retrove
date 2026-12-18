import { BYTE_BITS, readUint16, readUint32, text } from "./bytes";
import { ColorModel, type ImageHeader } from "./types";

const Field = { HeaderSize: 14, Width: 18, Height: 22, Depth: 28, Bytes: 30 } as const;
const SHORT = 2;
const INFO_HEADER_BYTES = 40;
const MAX_INDEXED_DEPTH = 8;
const ALPHA_DEPTH = 32;
const NEGATIVE_FLIP = 0x1_0000_0000;
const SIGN_BIT = 0x8000_0000;

/** The size and depth in a BMP header with a BITMAPINFOHEADER or later. */
export function parseBmp(bytes: Uint8Array): ImageHeader | undefined {
  if (bytes.length < Field.Bytes || text(bytes, 0, SHORT) !== "BM") return undefined;
  if (readUint32(bytes, Field.HeaderSize, true) < INFO_HEADER_BYTES) return undefined;
  const signedHeight = readUint32(bytes, Field.Height, true);
  const height = signedHeight >= SIGN_BIT ? NEGATIVE_FLIP - signedHeight : signedHeight;
  const depth = readUint16(bytes, Field.Depth, true);
  const width = readUint32(bytes, Field.Width, true);
  if (!width || !height) return undefined;
  return {
    width,
    height,
    depth: depth <= MAX_INDEXED_DEPTH ? depth : BYTE_BITS,
    colorModel: ColorModel.RGB,
    hasAlpha: depth === ALPHA_DEPTH,
    indexed: depth <= MAX_INDEXED_DEPTH,
  };
}
