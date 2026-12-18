import { FACE_ROWS } from "./face-rows";

export interface CtFont {
  readonly postScript: string;
  readonly family: string;
  readonly fullName: string;
  readonly size: number;
  readonly ascent: number;
  readonly descent: number;
  readonly leading: number;
  readonly unitsPerEm: number;
  readonly capHeight: number;
  readonly xHeight: number;
  readonly box: readonly [number, number, number, number];
  readonly traits: number;
  /** Extra line space above the baseline, in points. */
  readonly lineGap: number;
}
interface Face extends Omit<CtFont, "size" | "lineGap"> {
  readonly gapRatio: number;
}
export const DEFAULT_FONT_NAME = "Helvetica";
export const DEFAULT_FONT_SIZE = 12;
export const FontTrait = { Italic: 1, Bold: 2, MonoSpace: 1024 } as const;
const PER_MILLE = 1000;
/** Keeps a gap that is a whole number of points from rounding up. */
const GAP_TOLERANCE = 1e-6;
const FIELDS = { PostScript: 0, Family: 1, Full: 2, Metrics: 3, Traits: 4, Gap: 5 } as const;

function parseFace(row: string): Face {
  const parts = row.split("|");
  const [ascent = 0, descent = 0, leading = 0, unitsPerEm = 0, cap = 0, xHeight = 0, ...box] = (
    parts[FIELDS.Metrics] ?? ""
  )
    .split(" ")
    .map(Number);
  const [x = 0, y = 0, width = 0, height = 0] = box.map((value) => value / PER_MILLE);
  return {
    postScript: parts[FIELDS.PostScript] ?? "",
    family: parts[FIELDS.Family] ?? "",
    fullName: parts[FIELDS.Full] ?? "",
    ascent: ascent / PER_MILLE,
    descent: descent / PER_MILLE,
    leading: leading / PER_MILLE,
    unitsPerEm,
    capHeight: cap / PER_MILLE,
    xHeight: xHeight / PER_MILLE,
    box: [x, y, width, height],
    traits: Number(parts[FIELDS.Traits]),
    gapRatio: Number(parts[FIELDS.Gap]),
  };
}
const faces = new Map<string, Face>();
const families = new Map<string, Face>();
for (const row of FACE_ROWS) {
  const face = parseFace(row);
  faces.set(face.postScript.toLowerCase(), face);
  faces.set(face.fullName.toLowerCase(), face);
  if (!families.has(face.family.toLowerCase())) families.set(face.family.toLowerCase(), face);
}
const fallback = faces.get(DEFAULT_FONT_NAME.toLowerCase());

/** The face CTFontCreateWithName finds for a name, scaled to `size`; Helvetica stands in for unknown names. */
export function createFont(name: string, size: number): CtFont | undefined {
  const key = name.toLowerCase();
  const face =
    faces.get(key) ?? faces.get(key.replaceAll(" ", "")) ?? families.get(key) ?? fallback;
  if (!face) return undefined;
  const points = size > 0 ? size : DEFAULT_FONT_SIZE;
  const { gapRatio, box, ...rest } = face;
  const [x, y, width, height] = box;
  return {
    ...rest,
    size: points,
    ascent: face.ascent * points,
    descent: face.descent * points,
    leading: face.leading * points,
    capHeight: face.capHeight * points,
    xHeight: face.xHeight * points,
    box: [x * points, y * points, width * points, height * points],
    lineGap: Math.ceil(gapRatio * points - GAP_TOLERANCE),
  };
}

const WEIGHTS: ReadonlyArray<readonly [string, number]> = Object.entries({
  UltraLight: 100,
  Thin: 200,
  Light: 300,
  Medium: 500,
});
const BOLD_WEIGHT = 700;
const NORMAL_WEIGHT = 400;
const GENERIC_FAMILIES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(courier|menlo)/i, "monospace"],
  [/^(times|georgia|palatino|baskerville|cochin|didot)/i, "serif"],
];

/** A canvas font shorthand that draws and measures `font` with the closest installed face. */
export function cssFont(font: CtFont): string {
  const light = WEIGHTS.find(([word]) => font.postScript.includes(word))?.[1];
  const weight = font.traits & FontTrait.Bold ? BOLD_WEIGHT : (light ?? NORMAL_WEIGHT);
  const style = font.traits & FontTrait.Italic ? "italic" : "normal";
  const generic =
    GENERIC_FAMILIES.find(([pattern]) => pattern.test(font.family))?.[1] ?? "sans-serif";
  return `${style} ${weight} ${font.size}px "${font.family}", ${generic}`;
}
