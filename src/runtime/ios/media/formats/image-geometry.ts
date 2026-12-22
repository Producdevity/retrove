import type { MediaHost } from "../objects/media-host";
import { numberIn, textEntries } from "../objects/media-host";

/** Which keys of a clean aperture dictionary name a number, and its exact fraction. */
const APERTURE_FIELDS = {
  width: "Width",
  height: "Height",
  horizontal: "HorizontalOffset",
  vertical: "VerticalOffset",
} as const;
const RATIONAL_SUFFIX = "AsRational";
const HALF = 2;

export interface Size {
  readonly width: number;
  readonly height: number;
}
/** The size of the clean aperture and the offset of its centre, which grows right and down. */
export interface Aperture extends Size {
  readonly horizontal: number;
  readonly vertical: number;
}

/** Reads a clean aperture dictionary, or the whole image when there is none. */
export function apertureOf(host: MediaHost, dictionary: number, size: Size): Aperture {
  const entries = textEntries(host, dictionary);
  const field = (name: string, missing: number): number => {
    const exact = entries.get(name + RATIONAL_SUFFIX);
    if (exact && host.isKind(exact, "NSArray")) {
      const [numerator, denominator] = host
        .items(exact)
        .map((item) => Number(numberIn(host, item) ?? 0));
      if (numerator !== undefined && denominator) return numerator / denominator;
    }
    return Number(numberIn(host, entries.get(name)) ?? missing);
  };
  return {
    width: field(APERTURE_FIELDS.width, size.width),
    height: field(APERTURE_FIELDS.height, size.height),
    horizontal: field(APERTURE_FIELDS.horizontal, 0),
    vertical: field(APERTURE_FIELDS.vertical, 0),
  };
}
/** The clean aperture as x, y, width and height from the top-left or the bottom-left corner. */
export function apertureRect(
  { width, height, horizontal, vertical }: Aperture,
  size: Size,
  fromTop: boolean,
): number[] {
  return [
    (size.width - width) / HALF + horizontal,
    (size.height - height) / HALF + (fromTop ? vertical : -vertical),
    width,
    height,
  ];
}
/** How much wider than high a pixel is, 1 without a usable pixel aspect ratio dictionary. */
export function pixelAspect(host: MediaHost, dictionary: number): number {
  const entries = textEntries(host, dictionary),
    horizontal = Number(numberIn(host, entries.get("HorizontalSpacing")) ?? 0),
    vertical = Number(numberIn(host, entries.get("VerticalSpacing")) ?? 0);
  return horizontal > 0 && vertical > 0 ? horizontal / vertical : 1;
}
