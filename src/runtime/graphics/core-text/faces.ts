import { FACE_ROWS } from "./face-rows";
import { fontName, fontStyle, type FontMetrics } from "../core-graphics/font-metrics";
import { installedGlyphs, systemGlyphs, type Glyphs } from "../fonts/glyphs";

/** One typeface; its metrics are shares of the point size. */
export interface Face {
  readonly postScript: string;
  readonly family: string;
  readonly fullName: string;
  readonly ascent: number;
  readonly descent: number;
  readonly leading: number;
  readonly unitsPerEm: number;
  readonly capHeight: number;
  readonly xHeight: number;
  readonly box: readonly [number, number, number, number];
  readonly traits: number;
  /** Extra line space above the baseline. */
  readonly gapRatio: number;
  /** The CSS that draws the face. */
  readonly canvas: CanvasFace;
  /** A canvas font shorthand that draws and measures the face at `size`. */
  readonly css: (size: number) => string;
  readonly glyphs: Glyphs;
  /** The font file; undefined for the system's own faces, whose files are not here. */
  readonly bytes: Uint8Array | undefined;
}
export interface CanvasFace {
  readonly family: string;
  readonly weight: string;
  readonly style: string;
}
export const FontTrait = { Italic: 1, Bold: 2, MonoSpace: 1024 } as const;
const DEFAULT_FACE = "helvetica";
const PER_MILLE = 1000;
const FIELDS = { PostScript: 0, Family: 1, Full: 2, Metrics: 3, Traits: 4, Gap: 5 } as const;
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

/** Draws a system face with the closest one the browser has. */
function systemCanvas(postScript: string, family: string, traits: number): CanvasFace {
  const light = WEIGHTS.find(([word]) => postScript.includes(word))?.[1];
  const weight = traits & FontTrait.Bold ? BOLD_WEIGHT : (light ?? NORMAL_WEIGHT);
  const style = traits & FontTrait.Italic ? "italic" : "normal";
  const generic = GENERIC_FAMILIES.find(([pattern]) => pattern.test(family))?.[1] ?? "sans-serif";
  return { family: `"${family}", ${generic}`, weight: String(weight), style };
}
function parseFace(row: string): Face {
  const parts = row.split("|");
  const [ascent = 0, descent = 0, leading = 0, unitsPerEm = 0, cap = 0, xHeight = 0, ...box] = (
    parts[FIELDS.Metrics] ?? ""
  )
    .split(" ")
    .map(Number);
  const [x = 0, y = 0, width = 0, height = 0] = box.map((value) => value / PER_MILLE);
  const postScript = parts[FIELDS.PostScript] ?? "",
    family = parts[FIELDS.Family] ?? "",
    traits = Number(parts[FIELDS.Traits]),
    canvas = systemCanvas(postScript, family, traits);
  return {
    ...{ postScript, family, traits, unitsPerEm },
    fullName: parts[FIELDS.Full] ?? "",
    ascent: ascent / PER_MILLE,
    descent: descent / PER_MILLE,
    leading: leading / PER_MILLE,
    capHeight: cap / PER_MILLE,
    xHeight: xHeight / PER_MILLE,
    box: [x, y, width, height],
    gapRatio: Number(parts[FIELDS.Gap]),
    canvas,
    css: (size) => `${canvas.style} ${canvas.weight} ${size}px ${canvas.family}`,
    glyphs: systemGlyphs,
    bytes: undefined,
  };
}
const faces = new Map<string, Face>();
const families = new Map<string, Face[]>();
for (const row of FACE_ROWS) {
  const face = parseFace(row),
    family = face.family.toLowerCase();
  faces.set(face.postScript.toLowerCase(), face);
  faces.set(face.fullName.toLowerCase(), face);
  families.set(family, [...(families.get(family) ?? []), face]);
}
/** Every system face once. */
export const systemFaces: readonly Face[] = [...families.values()].flat();
export const defaultFace = faces.get(DEFAULT_FACE);

/** The system face with this PostScript or full name, or the first of the family with this name. */
export function systemFace(name: string): Face | undefined {
  const key = name.toLowerCase();
  return faces.get(key) ?? faces.get(key.replaceAll(" ", "")) ?? families.get(key)?.[0];
}
/** The faces of a system family; empty for other families. */
export function systemFamily(name: string): readonly Face[] {
  return families.get(name.toLowerCase()) ?? [];
}

/** The face of a font file, drawn by canvas text as `cssFamily`. */
export function installedFace(cssFamily: string, bytes: Uint8Array, metrics: FontMetrics): Face {
  const em = metrics.unitsPerEm || 1;
  const style = fontStyle(bytes);
  const postScript = fontName(bytes, "postScript") ?? "",
    fullName = fontName(bytes, "full") ?? postScript;
  const [x, y, width, height] = metrics.box;
  return {
    ...{ postScript, fullName, bytes },
    family: fontName(bytes, "family") ?? fullName,
    ascent: metrics.ascent / em,
    descent: -metrics.descent / em,
    leading: metrics.leading / em,
    unitsPerEm: metrics.unitsPerEm,
    capHeight: metrics.capHeight / em,
    xHeight: metrics.xHeight / em,
    box: [x / em, y / em, width / em, height / em],
    traits:
      (style.italic ? FontTrait.Italic : 0) |
      (style.bold ? FontTrait.Bold : 0) |
      (style.monoSpace ? FontTrait.MonoSpace : 0),
    gapRatio: 0,
    canvas: { family: `"${cssFamily}"`, weight: "normal", style: "normal" },
    css: (size) => `${size}px "${cssFamily}"`,
    glyphs: installedGlyphs(bytes),
  };
}
