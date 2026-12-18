import type { Font } from "./fonts";

export interface FontFace {
  readonly name: string;
  readonly weight: string;
  readonly style: string;
}
export interface FontFamily {
  readonly name: string;
  /** CSS family list that stands in for the family in a browser. */
  readonly css: string;
  readonly faces: readonly FontFace[];
}
const Weight = {
  Regular: "normal",
  Bold: "bold",
  Medium: "500",
  Light: "300",
  Thin: "100",
} as const;
const Style = { Upright: "normal", Italic: "italic" } as const;
const face = (name: string, weight: string = Weight.Regular, style: string = Style.Upright) => ({
  name,
  weight,
  style,
});
const SANS = "sans-serif";
const SERIF = "serif";
const MONOSPACE = "monospace";

/** The families iOS 7 ships that a browser can stand in for, with their PostScript names. */
export const FONT_FAMILIES: readonly FontFamily[] = [
  {
    name: "Arial",
    css: `Arial, ${SANS}`,
    faces: [
      face("ArialMT"),
      face("Arial-BoldMT", Weight.Bold),
      face("Arial-ItalicMT", Weight.Regular, Style.Italic),
      face("Arial-BoldItalicMT", Weight.Bold, Style.Italic),
    ],
  },
  {
    name: "Courier",
    css: MONOSPACE,
    faces: [
      face("Courier"),
      face("Courier-Bold", Weight.Bold),
      face("Courier-Oblique", Weight.Regular, Style.Italic),
      face("Courier-BoldOblique", Weight.Bold, Style.Italic),
    ],
  },
  {
    name: "Courier New",
    css: `"Courier New", ${MONOSPACE}`,
    faces: [
      face("CourierNewPSMT"),
      face("CourierNewPS-BoldMT", Weight.Bold),
      face("CourierNewPS-ItalicMT", Weight.Regular, Style.Italic),
      face("CourierNewPS-BoldItalicMT", Weight.Bold, Style.Italic),
    ],
  },
  {
    name: "Georgia",
    css: `Georgia, ${SERIF}`,
    faces: [
      face("Georgia"),
      face("Georgia-Bold", Weight.Bold),
      face("Georgia-Italic", Weight.Regular, Style.Italic),
      face("Georgia-BoldItalic", Weight.Bold, Style.Italic),
    ],
  },
  {
    name: "Helvetica",
    css: SANS,
    faces: [
      face("Helvetica"),
      face("Helvetica-Bold", Weight.Bold),
      face("Helvetica-BoldOblique", Weight.Bold, Style.Italic),
      face("Helvetica-Light", Weight.Light),
      face("Helvetica-LightOblique", Weight.Light, Style.Italic),
      face("Helvetica-Oblique", Weight.Regular, Style.Italic),
    ],
  },
  {
    name: "Helvetica Neue",
    css: SANS,
    faces: [
      face("HelveticaNeue"),
      face("HelveticaNeue-Bold", Weight.Bold),
      face("HelveticaNeue-BoldItalic", Weight.Bold, Style.Italic),
      face("HelveticaNeue-Italic", Weight.Regular, Style.Italic),
      face("HelveticaNeue-Light", Weight.Light),
      face("HelveticaNeue-LightItalic", Weight.Light, Style.Italic),
      face("HelveticaNeue-Medium", Weight.Medium),
      face("HelveticaNeue-Thin", Weight.Thin),
      face("HelveticaNeue-UltraLight", Weight.Thin),
    ],
  },
  {
    name: "Times New Roman",
    css: `"Times New Roman", ${SERIF}`,
    faces: [
      face("TimesNewRomanPSMT"),
      face("TimesNewRomanPS-BoldMT", Weight.Bold),
      face("TimesNewRomanPS-ItalicMT", Weight.Regular, Style.Italic),
      face("TimesNewRomanPS-BoldItalicMT", Weight.Bold, Style.Italic),
    ],
  },
  {
    name: "Verdana",
    css: `Verdana, ${SANS}`,
    faces: [
      face("Verdana"),
      face("Verdana-Bold", Weight.Bold),
      face("Verdana-Italic", Weight.Regular, Style.Italic),
      face("Verdana-BoldItalic", Weight.Bold, Style.Italic),
    ],
  },
];

const BY_NAME = new Map(
  FONT_FAMILIES.flatMap((family) =>
    family.faces.map((entry) => [entry.name.toLowerCase(), { family, face: entry }] as const),
  ),
);

/** The catalog font with this PostScript name, at `size`. */
export function catalogFont(name: string, size: number): Font | undefined {
  const entry = BY_NAME.get(name.toLowerCase());
  if (!entry) return undefined;
  return {
    name: entry.face.name,
    family: entry.family.css,
    size,
    weight: entry.face.weight,
    style: entry.face.style,
  };
}

/** The family a PostScript name belongs to; unknown names fall back to what precedes the style. */
export function familyOfName(name: string): string {
  return BY_NAME.get(name.toLowerCase())?.family.name ?? name.split("-")[0] ?? name;
}

const BOLD_WEIGHTS = new Set<string>([Weight.Bold]);
/** The face of `family` that best matches the traits, or its regular face. */
export function familyFace(familyName: string, bold: boolean, italic: boolean): string | undefined {
  const family = FONT_FAMILIES.find((each) => each.name.toLowerCase() === familyName.toLowerCase());
  if (!family) return undefined;
  const wanted = (entry: FontFace) =>
    BOLD_WEIGHTS.has(entry.weight) === bold && (entry.style === Style.Italic) === italic;
  return (family.faces.find(wanted) ?? family.faces[0])?.name;
}
export const isBold = (font: Font): boolean => BOLD_WEIGHTS.has(font.weight);
export const isItalic = (font: Font): boolean => font.style === Style.Italic;
