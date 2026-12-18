import type { PropertyRecord, PropertyValue } from "./property-values";
import type { TagMap, TagValue, TiffTags } from "./tiff";

/** Orientation tag of the first directory. */
export const ORIENTATION_TAG = 0x0112;
const TIFF_NAMES: Readonly<Record<number, string>> = {
  0x0103: "Compression",
  0x0106: "PhotometricInterpretation",
  0x010d: "DocumentName",
  0x010e: "ImageDescription",
  0x010f: "Make",
  0x0110: "Model",
  [ORIENTATION_TAG]: "Orientation",
  0x011a: "XResolution",
  0x011b: "YResolution",
  0x0128: "ResolutionUnit",
  0x012d: "TransferFunction",
  0x0131: "Software",
  0x0132: "DateTime",
  0x013b: "Artist",
  0x013c: "HostComputer",
  0x013e: "WhitePoint",
  0x013f: "PrimaryChromaticities",
  0x8298: "Copyright",
};
const Tag = {
  ExifVersion: 0x9000,
  FlashPixVersion: 0xa000,
  ComponentsConfiguration: 0x9101,
  FileSource: 0xa300,
  SceneType: 0xa301,
} as const;
const VERSION_TAGS: ReadonlySet<number> = new Set([Tag.ExifVersion, Tag.FlashPixVersion]);
const BYTE_ARRAY_TAGS: ReadonlySet<number> = new Set([
  Tag.ComponentsConfiguration,
  Tag.FileSource,
  Tag.SceneType,
]);
const EXIF_NAMES: Readonly<Record<number, string>> = {
  0x829a: "ExposureTime",
  0x829d: "FNumber",
  0x8822: "ExposureProgram",
  0x8827: "ISOSpeedRatings",
  0x8830: "SensitivityType",
  0x9000: "ExifVersion",
  0x9003: "DateTimeOriginal",
  0x9004: "DateTimeDigitized",
  0x9101: "ComponentsConfiguration",
  0x9102: "CompressedBitsPerPixel",
  0x9201: "ShutterSpeedValue",
  0x9202: "ApertureValue",
  0x9203: "BrightnessValue",
  0x9204: "ExposureBiasValue",
  0x9205: "MaxApertureValue",
  0x9206: "SubjectDistance",
  0x9207: "MeteringMode",
  0x9208: "LightSource",
  0x9209: "Flash",
  0x920a: "FocalLength",
  0x9214: "SubjectArea",
  0x9290: "SubsecTime",
  0x9291: "SubsecTimeOriginal",
  0x9292: "SubsecTimeDigitized",
  0xa000: "FlashPixVersion",
  0xa001: "ColorSpace",
  0xa002: "PixelXDimension",
  0xa003: "PixelYDimension",
  0xa20e: "FocalPlaneXResolution",
  0xa20f: "FocalPlaneYResolution",
  0xa210: "FocalPlaneResolutionUnit",
  0xa217: "SensingMethod",
  0xa300: "FileSource",
  0xa301: "SceneType",
  0xa401: "CustomRendered",
  0xa402: "ExposureMode",
  0xa403: "WhiteBalance",
  0xa404: "DigitalZoomRatio",
  0xa405: "FocalLenIn35mmFilm",
  0xa406: "SceneCaptureType",
  0xa407: "GainControl",
  0xa408: "Contrast",
  0xa409: "Saturation",
  0xa40a: "Sharpness",
  0xa40c: "SubjectDistRange",
  0xa420: "ImageUniqueID",
  0xa430: "CameraOwnerName",
  0xa431: "BodySerialNumber",
  0xa432: "LensSpecification",
  0xa433: "LensMake",
  0xa434: "LensModel",
  0xa435: "LensSerialNumber",
};
const GPS_NAMES: Readonly<Record<number, string>> = {
  0x00: "GPSVersion",
  0x01: "LatitudeRef",
  0x03: "LongitudeRef",
  0x05: "AltitudeRef",
  0x06: "Altitude",
  0x08: "Satellites",
  0x09: "Status",
  0x0a: "MeasureMode",
  0x0b: "DOP",
  0x0c: "SpeedRef",
  0x0d: "Speed",
  0x0e: "TrackRef",
  0x0f: "Track",
  0x10: "ImgDirectionRef",
  0x11: "ImgDirection",
  0x12: "MapDatum",
  0x13: "DestLatitudeRef",
  0x15: "DestLongitudeRef",
  0x17: "DestBearingRef",
  0x18: "DestBearing",
  0x19: "DestDistanceRef",
  0x1a: "DestDistance",
  0x1b: "ProcessingMethod",
  0x1c: "AreaInformation",
  0x1d: "DateStamp",
  0x1e: "Differential",
};
const Gps = {
  Latitude: 0x02,
  Longitude: 0x04,
  TimeStamp: 0x07,
  DestLatitude: 0x14,
  DestLongitude: 0x16,
};
const SOUTH_OR_WEST = new Set(["S", "W"]);
const DEGREES = { Minutes: 60, Seconds: 3600 } as const;
const VERSION_DIGITS = { Major: 2, Minor: 3, Patch: 4 } as const;
const TIME_PARTS = 3;
const SECOND_DECIMALS = 2;

const isNumbers = (value: TagValue | undefined): value is readonly number[] => Array.isArray(value);
function bytesAsValue(bytes: Uint8Array): PropertyValue {
  return bytes.length === 1 ? (bytes[0] ?? 0) : Array.from(bytes);
}
/** "0221" is version 2.2.1 and is reported as [2, 2, 1]. */
function version(bytes: Uint8Array): PropertyValue {
  const digits = String.fromCharCode(...bytes);
  if (!/^\d{4}$/u.test(digits)) return Array.from(bytes);
  return [
    Number(digits.slice(0, VERSION_DIGITS.Major)),
    Number(digits.slice(VERSION_DIGITS.Major, VERSION_DIGITS.Minor)),
    Number(digits.slice(VERSION_DIGITS.Minor, VERSION_DIGITS.Patch)),
  ];
}
function plain(tag: number, value: TagValue): PropertyValue | undefined {
  if (value instanceof Uint8Array) {
    if (VERSION_TAGS.has(tag)) return version(value);
    return BYTE_ARRAY_TAGS.has(tag) ? bytesAsValue(value) : undefined;
  }
  return value;
}
function named(tags: TagMap, names: Readonly<Record<number, string>>): PropertyRecord {
  const record: PropertyRecord = {};
  for (const [tag, value] of tags) {
    const name = names[tag];
    const converted = name ? plain(tag, value) : undefined;
    if (name && converted !== undefined) record[name] = converted;
  }
  return record;
}
/** Degrees, minutes and seconds as decimal degrees, negated for the southern or western side. */
function coordinate(
  value: TagValue | undefined,
  reference: TagValue | undefined,
): number | undefined {
  if (!isNumbers(value)) return undefined;
  const [degrees = 0, minutes = 0, seconds = 0] = value;
  const magnitude = degrees + minutes / DEGREES.Minutes + seconds / DEGREES.Seconds;
  return typeof reference === "string" && SOUTH_OR_WEST.has(reference) ? -magnitude : magnitude;
}
function clock(value: TagValue | undefined): string | undefined {
  if (!isNumbers(value) || value.length < TIME_PARTS) return undefined;
  const [hours = 0, minutes = 0, seconds = 0] = value;
  const pad = (part: number) => String(Math.floor(part)).padStart(SECOND_DECIMALS, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}
function gpsRecord(tags: TagMap): PropertyRecord {
  const record = named(tags, GPS_NAMES);
  const pairs = [
    ["Latitude", Gps.Latitude, Gps.Latitude - 1],
    ["Longitude", Gps.Longitude, Gps.Longitude - 1],
    ["DestLatitude", Gps.DestLatitude, Gps.DestLatitude - 1],
    ["DestLongitude", Gps.DestLongitude, Gps.DestLongitude - 1],
  ] as const;
  for (const [name, tag, reference] of pairs) {
    const value = coordinate(tags.get(tag), tags.get(reference));
    if (value !== undefined) record[name] = value;
  }
  const time = clock(tags.get(Gps.TimeStamp));
  if (time) record["TimeStamp"] = time;
  return record;
}

export interface MetadataDictionaries {
  readonly tiff: PropertyRecord;
  readonly exif: PropertyRecord;
  readonly gps: PropertyRecord;
  /** Orientation of the first directory, 1 through 8. */
  readonly orientation: number | undefined;
}
/** The {TIFF}, {Exif} and {GPS} dictionaries ImageIO reports for the tags of a file. */
export function metadataDictionaries(tags: TiffTags): MetadataDictionaries {
  const orientation = tags.ifd0.get(ORIENTATION_TAG);
  return {
    tiff: named(tags.ifd0, TIFF_NAMES),
    exif: named(tags.exif, EXIF_NAMES),
    gps: gpsRecord(tags.gps),
    orientation: typeof orientation === "number" ? orientation : undefined,
  };
}
