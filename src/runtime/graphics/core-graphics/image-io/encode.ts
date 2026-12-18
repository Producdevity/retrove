import { ALPHA_OFFSET, OPAQUE, RGBA_CHANNELS } from "../../../formats/image/bytes";
import { encodeJpeg } from "../../../formats/image/jpeg-encoder";
import { PngTextKey, encodePng } from "../../../formats/image/png";
import type { PropertyRecord } from "../../../formats/image/property-values";
import { ImageType, type ImageTypeId, type Raster } from "../../../formats/image/types";
import { DestinationKey, GROUP_TIFF, PropertyKey } from "./keys";
import { asNumber, asRecord } from "./values";

const PNG_GROUP = "{PNG}";
const DEFAULT_DPI = 72;
const DEFAULT_QUALITY = 0.8;
const GAMMA_KEY = "Gamma";
const COLOR_MAXIMUM = 255;

/** The formats a CGImageDestination writes. */
export const DESTINATION_TYPES: readonly ImageTypeId[] = [ImageType.Png, ImageType.Jpeg];

export interface EncodeRequest {
  readonly type: ImageTypeId;
  readonly raster: Raster;
  readonly properties: PropertyRecord;
  /** Colour JPEG output flattens transparency onto, as 0 to 1 channels. */
  readonly background: readonly [number, number, number] | undefined;
}
const hasAlpha = ({ rgba }: Raster): boolean => {
  for (let at = ALPHA_OFFSET; at < rgba.length; at += RGBA_CHANNELS)
    if ((rgba[at] ?? OPAQUE) < OPAQUE) return true;
  return false;
};
function density(properties: PropertyRecord): readonly [number, number] {
  const width = asNumber(properties[PropertyKey.DpiWidth]) ?? DEFAULT_DPI;
  const height = asNumber(properties[PropertyKey.DpiHeight]) ?? width;
  return [width, height];
}
function orientation(properties: PropertyRecord): number | undefined {
  return (
    asNumber(properties[DestinationKey.Orientation]) ??
    asNumber(properties[PropertyKey.Orientation]) ??
    asNumber(asRecord(properties[GROUP_TIFF])?.[PropertyKey.Orientation])
  );
}
function pngText(properties: PropertyRecord): Record<string, string> {
  const group = asRecord(properties[PNG_GROUP]);
  const text: Record<string, string> = {};
  for (const [keyword, key] of Object.entries(PngTextKey)) {
    const value = group?.[key];
    if (typeof value === "string") text[keyword] = value;
  }
  return text;
}
/** The bytes of a PNG or JPEG file holding `raster`. */
export function encodeImage({ type, raster, properties, background }: EncodeRequest): Uint8Array {
  const { width, height, rgba } = raster;
  const dpi = density(properties);
  if (type === ImageType.Jpeg) {
    const quality = asNumber(properties[DestinationKey.Quality]) ?? DEFAULT_QUALITY;
    const [red = 0, green = 0, blue = 0] = background ?? [];
    const turn = orientation(properties);
    return encodeJpeg({
      width,
      height,
      rgba,
      quality,
      dpi,
      background: [red * COLOR_MAXIMUM, green * COLOR_MAXIMUM, blue * COLOR_MAXIMUM],
      ...(turn === undefined ? {} : { orientation: turn }),
    });
  }
  const gamma = asNumber(asRecord(properties[PNG_GROUP])?.[GAMMA_KEY]);
  return encodePng({
    width,
    height,
    rgba,
    alpha: hasAlpha(raster),
    dpi,
    text: pngText(properties),
    ...(gamma === undefined ? {} : { gamma }),
  });
}
