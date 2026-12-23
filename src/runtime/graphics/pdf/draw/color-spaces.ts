import { cmykToRgba } from "../../core-graphics/cmyk";
import { labToRgb } from "../../core-graphics/lab";
import type { PdfDocument } from "../file/document";
import type { Fields } from "../file/objects";
import { arrayItems, fieldsOf, type PdfObject } from "../file/objects";
import { createFunctions } from "./functions";

export type Rgb = readonly [red: number, green: number, blue: number];
/** A color space as conversions to RGB, all from 0 to 1. */
export interface ColorSpace {
  readonly components: number;
  /** The color a content stream starts with after choosing the space. */
  readonly initial: readonly number[];
  /** The default /Decode array of images with samples of this many bits. */
  readonly decode: (bits: number) => readonly number[];
  readonly rgb: (values: readonly number[]) => Rgb;
  /** Set for pattern spaces: what uncolored patterns are painted in. */
  readonly pattern?: { readonly under: ColorSpace | undefined };
}
export const BLACK: Rgb = [0, 0, 0];
const MAX_DEPTH = 8;
const COLOR_MAXIMUM = 255;
const BYTE_BITS = 8;
const DEFAULT_AB_RANGE = 100;
const LIGHTNESS = 100;
const Components = { Gray: 1, Rgb: 3, Cmyk: 4 } as const;
const unitDecode = (components: number) => () =>
  Array.from({ length: components }, () => [0, 1]).flat();

export const GRAY: ColorSpace = {
  components: Components.Gray,
  initial: [0],
  decode: unitDecode(Components.Gray),
  rgb: ([gray = 0]) => [gray, gray, gray],
};
export const RGB: ColorSpace = {
  components: Components.Rgb,
  initial: BLACK,
  decode: unitDecode(Components.Rgb),
  rgb: ([red = 0, green = 0, blue = 0]) => [red, green, blue],
};
export const CMYK: ColorSpace = {
  components: Components.Cmyk,
  initial: [0, 0, 0, 1],
  decode: unitDecode(Components.Cmyk),
  rgb: (values) => {
    const [red, green, blue] = cmykToRgba(values.slice(0, Components.Cmyk));
    return [red, green, blue];
  },
};
const patternSpace = (under: ColorSpace | undefined): ColorSpace => ({
  components: under?.components ?? 0,
  initial: [],
  decode: () => [],
  rgb: () => BLACK,
  pattern: { under },
});
const NAMED: ReadonlyMap<string, ColorSpace> = new Map([
  ...["DeviceGray", "G", "CalGray"].map((name) => [name, GRAY] as const),
  ...["DeviceRGB", "RGB", "CalRGB"].map((name) => [name, RGB] as const),
  ...["DeviceCMYK", "CMYK", "CalCMYK"].map((name) => [name, CMYK] as const),
]);
const BY_COUNT = new Map([GRAY, RGB, CMYK].map((space) => [space.components, space]));

function lab(fields: Fields | undefined): ColorSpace {
  const range = fields?.numbers("Range") ?? [
    -DEFAULT_AB_RANGE,
    DEFAULT_AB_RANGE,
    -DEFAULT_AB_RANGE,
    DEFAULT_AB_RANGE,
  ];
  return {
    components: Components.Rgb,
    initial: BLACK,
    decode: () => [0, LIGHTNESS, ...range],
    rgb: ([lightness = 0, a = 0, b = 0]) => labToRgb([lightness, a, b]),
  };
}

function indexed(base: ColorSpace, highest: number, table: Uint8Array): ColorSpace {
  const range = base.decode(BYTE_BITS);
  const colors: Rgb[] = [];
  const color = (index: number): Rgb => {
    const known = colors[index];
    if (known) return known;
    const values = Array.from({ length: base.components }, (_, component) => {
      const low = range[component + component] ?? 0,
        high = range[component + component + 1] ?? 1;
      const byte = table[index * base.components + component] ?? 0;
      return low + (byte / COLOR_MAXIMUM) * (high - low);
    });
    return (colors[index] = base.rgb(values));
  };
  return {
    components: 1,
    initial: [0],
    decode: (bits) => [0, (1 << bits) - 1],
    rgb: ([index = 0]) => color(Math.min(highest, Math.max(0, Math.floor(index)))),
  };
}

function tinted(
  document: PdfDocument,
  names: number,
  base: ColorSpace,
  tint: PdfObject | undefined,
): ColorSpace | undefined {
  const convert = tint && createFunctions(document, tint);
  return (
    convert && {
      components: names,
      initial: Array.from({ length: names }, () => 1),
      decode: unitDecode(names),
      rgb: (values) => base.rgb(convert(values)),
    }
  );
}

const Item = { Kind: 0, Base: 1, High: 2, Table: 3, Alternate: 2, Tint: 3 } as const;

/** The color space an object names or describes, looking names up in `resources`. */
export function colorSpace(
  document: PdfDocument,
  resources: Fields,
  object: PdfObject | undefined,
  depth = 0,
): ColorSpace | undefined {
  const found = document.resolve(object);
  if (depth > MAX_DEPTH) return undefined;
  if (found.kind === "name") {
    if (found.value === "Pattern") return patternSpace(undefined);
    const known = NAMED.get(found.value);
    if (known) return known;
    const entry = resources.fields("ColorSpace")?.entry(found.value);
    return entry && colorSpace(document, resources, entry, depth + 1);
  }
  const items = arrayItems(document, found),
    kind = items?.[Item.Kind];
  if (!items || kind?.kind !== "name") return undefined;
  const inner = (at: number) => colorSpace(document, resources, items[at], depth + 1);
  switch (kind.value) {
    case "ICCBased": {
      const profile = fieldsOf(document, items[Item.Base]);
      const count = profile?.number("N") ?? 0;
      return (
        BY_COUNT.get(count) ??
        colorSpace(document, resources, profile?.entry("Alternate"), depth + 1)
      );
    }
    case "Lab":
      return lab(fieldsOf(document, items[Item.Base]));
    case "Pattern":
      return patternSpace(items[Item.Base] && inner(Item.Base));
    case "Indexed":
    case "I": {
      const base = inner(Item.Base),
        high = items[Item.High],
        table = items[Item.Table];
      if (!base || high?.kind !== "integer" || !table) return undefined;
      const bytes =
        table.kind === "string"
          ? table.bytes
          : table.kind === "stream"
            ? document.data(table)?.bytes
            : undefined;
      return bytes && indexed(base, high.value, bytes);
    }
    case "Separation":
    case "DeviceN": {
      const names = arrayItems(document, items[Item.Base] ?? found)?.length ?? 1,
        base = inner(Item.Alternate);
      return base && tinted(document, names, base, items[Item.Tint]);
    }
    default:
      return NAMED.get(kind.value);
  }
}

/** The space of a color given by its number of components alone. */
export const spaceOfCount = (count: number): ColorSpace => BY_COUNT.get(count) ?? GRAY;
export const cssColor = ([red, green, blue]: Rgb): string => {
  const channel = (value: number) =>
    Math.round(Math.min(1, Math.max(0, value)) * COLOR_MAXIMUM) || 0;
  return `rgb(${channel(red)},${channel(green)},${channel(blue)})`;
};
