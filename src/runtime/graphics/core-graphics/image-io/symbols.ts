import { GROUP_KEYS } from "./group-keys";

const PROPERTY_PREFIX = "kCGImageProperty";
const DICTIONARY = "Dictionary";
/** Values that differ from the key name, as ImageIO defines them. */
const EXCEPTIONS: Readonly<Record<string, string>> = {
  kCGImagePropertyDNGBackwardVersion: "DNGBackwardVersion",
  kCGImagePropertyDNGVersion: "DNGVersion",
  kCGImagePropertyExifSubsecTimeOrginal: "SubsecTimeOriginal",
  kCGImagePropertyExifVersion: "ExifVersion",
  kCGImagePropertyGPSDifferental: "Differential",
  kCGImagePropertyGPSVersion: "GPSVersion",
  kCGImagePropertyIPTCCaptionAbstract: "Caption/Abstract",
  kCGImagePropertyIPTCContactInfoAddress: "CiAdrExtadr",
  kCGImagePropertyIPTCContactInfoCity: "CiAdrCity",
  kCGImagePropertyIPTCContactInfoCountry: "CiAdrCtry",
  kCGImagePropertyIPTCContactInfoEmails: "CiEmailWork",
  kCGImagePropertyIPTCContactInfoPhones: "CiTelWork",
  kCGImagePropertyIPTCContactInfoPostalCode: "CiAdrPcode",
  kCGImagePropertyIPTCContactInfoStateProvince: "CiAdrRegion",
  kCGImagePropertyIPTCContactInfoWebURLs: "CiUrlWork",
  kCGImagePropertyIPTCCountryPrimaryLocationCode: "Country/PrimaryLocationCode",
  kCGImagePropertyIPTCCountryPrimaryLocationName: "Country/PrimaryLocationName",
  kCGImagePropertyIPTCProvinceState: "Province/State",
  kCGImagePropertyIPTCRightsUsageTerms: "UsageTerms",
  kCGImagePropertyIPTCWriterEditor: "Writer/Editor",
  kCGImagePropertyJFIFVersion: "JFIFVersion",
  kCGImagePropertyPNGCreationTime: "Creation Time",
};
const TOP_LEVEL = [
  "ColorModel",
  "DPIHeight",
  "DPIWidth",
  "Depth",
  "FileSize",
  "HasAlpha",
  "IsFloat",
  "IsIndexed",
  "Orientation",
  "PixelHeight",
  "PixelWidth",
  "ProfileName",
];
/** Groups ImageIO names a dictionary for without defining keys in it. */
const KEYLESS_GROUPS = "MakerApple MakerFuji MakerMinolta MakerOlympus MakerPentax Raw";
const COLOR_MODELS = { CMYK: "CMYK", Gray: "Gray", Lab: "Lab", RGB: "RGB" } as const;
const words = (text: string): string[] => text.trim().split(/\s+/u);

/** The per-format dictionaries, keyed by their "{Name}" string. */
export const dictionaryKey = (group: string): string => `{${group}}`;

function propertySymbols(): Record<string, string> {
  const symbols: Record<string, string> = {};
  for (const key of TOP_LEVEL) symbols[`${PROPERTY_PREFIX}${key}`] = key;
  for (const [model, value] of Object.entries(COLOR_MODELS))
    symbols[`${PROPERTY_PREFIX}ColorModel${model}`] = value;
  for (const group of words(KEYLESS_GROUPS))
    symbols[`${PROPERTY_PREFIX}${group}${DICTIONARY}`] = dictionaryKey(group);
  for (const [group, keys] of Object.entries(GROUP_KEYS)) {
    symbols[`${PROPERTY_PREFIX}${group}${DICTIONARY}`] = dictionaryKey(group);
    for (const key of words(keys)) {
      const name = `${PROPERTY_PREFIX}${group}${key}`;
      symbols[name] = EXCEPTIONS[name] ?? key;
    }
  }
  return symbols;
}
/** Options whose string is their own name. */
const OPTION_NAMES = `
  kCGImageSourceCreateThumbnailFromImageAlways kCGImageSourceCreateThumbnailFromImageIfAbsent
  kCGImageSourceCreateThumbnailWithTransform kCGImageSourceShouldAllowFloat
  kCGImageSourceShouldCache kCGImageSourceShouldCacheImmediately
  kCGImageSourceThumbnailMaxPixelSize kCGImageSourceTypeIdentifierHint
  kCGImageDestinationBackgroundColor kCGImageDestinationDateTime
  kCGImageDestinationLossyCompressionQuality kCGImageDestinationMergeMetadata
  kCGImageDestinationMetadata kCGImageDestinationOrientation
  kCGImageMetadataEnumerateRecursively kCGImageMetadataShouldExcludeXMP
  kCFErrorDomainCGImageMetadata
`;
const METADATA_NAMESPACES: Readonly<Record<string, readonly [uri: string, prefix: string]>> = {
  DublinCore: ["http://purl.org/dc/elements/1.1/", "dc"],
  Exif: ["http://ns.adobe.com/exif/1.0/", "exif"],
  ExifAux: ["http://ns.adobe.com/exif/1.0/aux/", "aux"],
  ExifEX: ["http://cipa.jp/exif/1.0/", "exifEX"],
  IPTCCore: ["http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/", "Iptc4xmpCore"],
  Photoshop: ["http://ns.adobe.com/photoshop/1.0/", "photoshop"],
  TIFF: ["http://ns.adobe.com/tiff/1.0/", "tiff"],
  XMPBasic: ["http://ns.adobe.com/xap/1.0/", "xmp"],
  XMPRights: ["http://ns.adobe.com/xap/1.0/rights/", "xmpRights"],
};
function namespaceSymbols(): Record<string, string> {
  const symbols: Record<string, string> = {};
  for (const [name, [uri, prefix]] of Object.entries(METADATA_NAMESPACES)) {
    symbols[`kCGImageMetadataNamespace${name}`] = uri;
    symbols[`kCGImageMetadataPrefix${name}`] = prefix;
  }
  return symbols;
}

/** Every ImageIO string constant, by symbol name. */
export const ImageIoSymbols: Readonly<Record<string, string>> = {
  ...propertySymbols(),
  ...Object.fromEntries(words(OPTION_NAMES).map((name) => [name, name])),
  ...namespaceSymbols(),
};
