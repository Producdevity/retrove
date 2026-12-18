/** Option and property keys ImageIO reads, as the constants' strings. */
export const SourceKey = {
  TypeHint: "kCGImageSourceTypeIdentifierHint",
  MaxPixelSize: "kCGImageSourceThumbnailMaxPixelSize",
  ThumbnailAlways: "kCGImageSourceCreateThumbnailFromImageAlways",
  ThumbnailIfAbsent: "kCGImageSourceCreateThumbnailFromImageIfAbsent",
  ThumbnailTransform: "kCGImageSourceCreateThumbnailWithTransform",
} as const;
export const DestinationKey = {
  Quality: "kCGImageDestinationLossyCompressionQuality",
  Background: "kCGImageDestinationBackgroundColor",
  Orientation: "kCGImageDestinationOrientation",
} as const;
export const PropertyKey = {
  DpiWidth: "DPIWidth",
  DpiHeight: "DPIHeight",
  Orientation: "Orientation",
} as const;
export const GROUP_TIFF = "{TIFF}";
