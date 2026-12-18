import { RGB_CHANNELS, SHORT_BYTES, readUint16, text } from "./bytes";
import { ColorModel, type ColorModelName, type ImageHeader } from "./types";

const Marker = {
  Prefix: 0xff,
  Start: 0xd8,
  Scan: 0xda,
  End: 0xd9,
  Jfif: 0xe0,
  Exif: 0xe1,
  FirstFrame: 0xc0,
  LastFrame: 0xcf,
  Huffman: 0xc4,
  Reserved: 0xc8,
  Arithmetic: 0xcc,
  Progressive: 0xc2,
  ProgressiveHierarchical: 0xc6,
  ProgressiveArithmetic: 0xca,
  ProgressiveDifferential: 0xce,
  FirstRestart: 0xd0,
  LastRestart: 0xd7,
  Temporary: 0x01,
} as const;
const NO_LENGTH: ReadonlySet<number> = new Set([Marker.Start, Marker.Temporary, Marker.End]);
const NOT_FRAMES: ReadonlySet<number> = new Set([
  Marker.Huffman,
  Marker.Reserved,
  Marker.Arithmetic,
]);
const PROGRESSIVE_FRAMES: ReadonlySet<number> = new Set([
  Marker.Progressive,
  Marker.ProgressiveHierarchical,
  Marker.ProgressiveArithmetic,
  Marker.ProgressiveDifferential,
]);
const JFIF_TAG = "JFIF\0";
const EXIF_TAG = "Exif\0\0";
const JFIF_FIELDS = { Version: 5, Units: 7, XDensity: 8, YDensity: 10, Bytes: 12 } as const;
const FRAME = { Precision: 0, Height: 1, Width: 3, Components: 5 } as const;
const COLOR_MODELS: Readonly<Record<number, ColorModelName>> = {
  1: ColorModel.Gray,
  [RGB_CHANNELS]: ColorModel.RGB,
  [RGB_CHANNELS + 1]: ColorModel.CMYK,
};

export interface JfifInfo {
  readonly version: readonly [number, number];
  readonly units: number;
  readonly xDensity: number;
  readonly yDensity: number;
}
export interface JpegInfo {
  readonly header: ImageHeader;
  readonly progressive: boolean;
  readonly jfif?: JfifInfo;
  /** The TIFF structure inside the Exif segment. */
  readonly tiff?: Uint8Array;
}

/** The frame header and the JFIF and Exif segments of a JPEG, or undefined without a frame. */
export function parseJpeg(bytes: Uint8Array): JpegInfo | undefined {
  let at = SHORT_BYTES;
  let header: ImageHeader | undefined,
    progressive = false,
    jfif: JfifInfo | undefined,
    tiff: Uint8Array | undefined;
  while (at + SHORT_BYTES <= bytes.length && bytes[at] === Marker.Prefix) {
    const marker = bytes[at + 1] ?? 0;
    if (marker === Marker.Prefix) {
      at++;
      continue;
    }
    if (NO_LENGTH.has(marker) || (marker >= Marker.FirstRestart && marker <= Marker.LastRestart)) {
      at += SHORT_BYTES;
      continue;
    }
    const length = readUint16(bytes, at + SHORT_BYTES);
    const body = at + SHORT_BYTES + SHORT_BYTES;
    const segment = bytes.subarray(body, at + SHORT_BYTES + length);
    if (marker === Marker.Scan) break;
    if (marker >= Marker.FirstFrame && marker <= Marker.LastFrame && !NOT_FRAMES.has(marker)) {
      const components = segment[FRAME.Components] ?? 0;
      header = {
        width: readUint16(segment, FRAME.Width),
        height: readUint16(segment, FRAME.Height),
        depth: segment[FRAME.Precision] ?? 0,
        colorModel: COLOR_MODELS[components] ?? ColorModel.RGB,
        hasAlpha: false,
        indexed: false,
      };
      progressive = PROGRESSIVE_FRAMES.has(marker);
    } else if (marker === Marker.Jfif && text(bytes, body, JFIF_TAG.length) === JFIF_TAG) {
      jfif ??= {
        version: [segment[JFIF_FIELDS.Version] ?? 1, segment[JFIF_FIELDS.Version + 1] ?? 0],
        units: segment[JFIF_FIELDS.Units] ?? 0,
        xDensity: readUint16(segment, JFIF_FIELDS.XDensity),
        yDensity: readUint16(segment, JFIF_FIELDS.YDensity),
      };
    } else if (marker === Marker.Exif && text(bytes, body, EXIF_TAG.length) === EXIF_TAG) {
      tiff ??= segment.subarray(EXIF_TAG.length);
    }
    at += SHORT_BYTES + length;
  }
  if (!header?.width || !header.height) return undefined;
  return { header, progressive, ...(jfif ? { jfif } : {}), ...(tiff ? { tiff } : {}) };
}
