import { parseBmp } from "./bmp";
import { metadataDictionaries } from "./exif";
import { clampedDelay, parseGif } from "./gif";
import { parseJpeg } from "./jpeg";
import { PngTextKey, parsePng } from "./png";
import type { PropertyRecord } from "./property-values";
import { sniffImageType } from "./sniff";
import { readTiff } from "./tiff";
import { ColorModel, ImageType, type ImageHeader, type ImageTypeId } from "./types";

/** Dictionary keys ImageIO nests format-specific properties under. */
export const PropertyGroup = {
  Png: "{PNG}",
  Gif: "{GIF}",
  Jfif: "{JFIF}",
  Tiff: "{TIFF}",
  Exif: "{Exif}",
  Gps: "{GPS}",
} as const;
const DEFAULT_DPI = 72;
const METERS_PER_INCH = 0.0254;
const INCHES_PER_CENTIMETER = 2.54;
const Units = { DotsPerInch: 1, DotsPerCentimeter: 2 } as const;
const GIF_COLOR_DEPTH = 8;

export interface ImageFacts {
  readonly type: ImageTypeId;
  readonly header: ImageHeader;
  readonly frameCount: number;
  /** Properties of the file as a whole. */
  readonly container: PropertyRecord;
  /** Properties shared by every image; per-frame GIF timing is added by `frameProperties`. */
  readonly image: PropertyRecord;
  readonly gifDelays: readonly number[];
  readonly hasGlobalColorMap: boolean;
  readonly orientation: number | undefined;
}

function baseProperties(
  header: ImageHeader,
  dpi: readonly [number, number] | undefined,
  orientation: number | undefined,
): PropertyRecord {
  const [dpiWidth, dpiHeight] = dpi ?? [DEFAULT_DPI, DEFAULT_DPI];
  return {
    PixelWidth: header.width,
    PixelHeight: header.height,
    Depth: header.depth,
    DPIWidth: dpiWidth,
    DPIHeight: dpiHeight,
    ColorModel: header.colorModel,
    HasAlpha: header.hasAlpha,
    ...(header.indexed ? { IsIndexed: true } : {}),
    ...(orientation === undefined ? {} : { Orientation: orientation }),
  };
}

function describePng(bytes: Uint8Array): ImageFacts | undefined {
  const info = parsePng(bytes);
  if (!info) return undefined;
  const png: PropertyRecord = { InterlaceType: info.interlaced ? 1 : 0 };
  if (info.gamma !== undefined) png["Gamma"] = info.gamma;
  if (info.srgbIntent !== undefined) png["sRGBIntent"] = info.srgbIntent;
  if (info.pixelsPerMeter) {
    png["XPixelsPerMeter"] = info.pixelsPerMeter[0];
    png["YPixelsPerMeter"] = info.pixelsPerMeter[1];
  }
  if (info.chromaticities) png["Chromaticities"] = [...info.chromaticities];
  for (const [keyword, key] of Object.entries(PngTextKey)) {
    const value = info.text[keyword];
    if (value !== undefined) png[key] = value;
  }
  if (info.modified) png["ModificationTime"] = info.modified;
  const dpi = info.pixelsPerMeter?.map((value) => value * METERS_PER_INCH);
  const [dpiX, dpiY] = dpi ?? [];
  return {
    type: ImageType.Png,
    header: info.header,
    frameCount: 1,
    container: { FileSize: bytes.length },
    image: {
      ...baseProperties(info.header, dpiX && dpiY ? [dpiX, dpiY] : undefined, undefined),
      [PropertyGroup.Png]: png,
    },
    gifDelays: [],
    hasGlobalColorMap: false,
    orientation: undefined,
  };
}

function describeJpeg(bytes: Uint8Array): ImageFacts | undefined {
  const info = parseJpeg(bytes);
  if (!info) return undefined;
  const tags = info.tiff ? readTiff(info.tiff) : undefined;
  const dictionaries = tags ? metadataDictionaries(tags) : undefined;
  let dpi: readonly [number, number] | undefined;
  const jfif: PropertyRecord = {};
  if (info.jfif) {
    const { units, xDensity, yDensity, version } = info.jfif;
    jfif["JFIFVersion"] = [...version];
    jfif["IsProgressive"] = info.progressive;
    jfif["DensityUnit"] = units;
    jfif["XDensity"] = xDensity;
    jfif["YDensity"] = yDensity;
    if (units === Units.DotsPerInch) dpi = [xDensity, yDensity];
    if (units === Units.DotsPerCentimeter)
      dpi = [xDensity * INCHES_PER_CENTIMETER, yDensity * INCHES_PER_CENTIMETER];
  }
  const groups: PropertyRecord = {
    ...(info.jfif ? { [PropertyGroup.Jfif]: jfif } : {}),
    ...(dictionaries && Object.keys(dictionaries.tiff).length
      ? { [PropertyGroup.Tiff]: dictionaries.tiff }
      : {}),
    ...(dictionaries && Object.keys(dictionaries.exif).length
      ? { [PropertyGroup.Exif]: dictionaries.exif }
      : {}),
    ...(dictionaries && Object.keys(dictionaries.gps).length
      ? { [PropertyGroup.Gps]: dictionaries.gps }
      : {}),
  };
  const orientation = dictionaries?.orientation;
  return {
    type: ImageType.Jpeg,
    header: info.header,
    frameCount: 1,
    container: { FileSize: bytes.length },
    image: { ...baseProperties(info.header, dpi, orientation), ...groups },
    gifDelays: [],
    hasGlobalColorMap: false,
    orientation,
  };
}

function describeGif(bytes: Uint8Array): ImageFacts | undefined {
  const info = parseGif(bytes);
  if (!info?.frames) return undefined;
  const header: ImageHeader = {
    width: info.width,
    height: info.height,
    depth: GIF_COLOR_DEPTH,
    colorModel: ColorModel.RGB,
    hasAlpha: true,
    indexed: true,
  };
  return {
    type: ImageType.Gif,
    header,
    frameCount: info.frames,
    container: { FileSize: bytes.length, [PropertyGroup.Gif]: { LoopCount: info.loopCount } },
    image: {
      ...baseProperties(header, [DEFAULT_DPI, DEFAULT_DPI], undefined),
      [PropertyGroup.Gif]: { HasGlobalColorMap: info.hasGlobalColorMap },
    },
    gifDelays: info.delays,
    hasGlobalColorMap: info.hasGlobalColorMap,
    orientation: undefined,
  };
}

function describeBmp(bytes: Uint8Array): ImageFacts | undefined {
  const header = parseBmp(bytes);
  if (!header) return undefined;
  return {
    type: ImageType.Bmp,
    header,
    frameCount: 1,
    container: { FileSize: bytes.length },
    image: baseProperties(header, undefined, undefined),
    gifDelays: [],
    hasGlobalColorMap: false,
    orientation: undefined,
  };
}

/** What a file's headers say about its images, or undefined when the type is unknown or the header is damaged. */
export function describeImage(bytes: Uint8Array): ImageFacts | undefined {
  switch (sniffImageType(bytes)) {
    case ImageType.Png:
      return describePng(bytes);
    case ImageType.Jpeg:
      return describeJpeg(bytes);
    case ImageType.Gif:
      return describeGif(bytes);
    case ImageType.Bmp:
      return describeBmp(bytes);
    default:
      return undefined;
  }
}

/** The properties of one image of the file. */
export function frameProperties(facts: ImageFacts, index: number): PropertyRecord {
  if (facts.type !== ImageType.Gif) return facts.image;
  const unclamped = facts.gifDelays[index] ?? 0;
  return {
    ...facts.image,
    [PropertyGroup.Gif]: {
      HasGlobalColorMap: facts.hasGlobalColorMap,
      DelayTime: clampedDelay(unclamped),
      UnclampedDelayTime: unclamped,
    },
  };
}
