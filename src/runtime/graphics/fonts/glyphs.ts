import { characterGlyphs, glyphCharacters } from "../core-graphics/font-tables";
import { fontMetrics } from "../core-graphics/font-metrics";

/** The numbering of a face's glyphs. */
export interface Glyphs {
  /** The glyph of a character, 0 when the face has none. */
  glyph(character: number): number;
  /** The character that draws a glyph, undefined when nothing maps to it. */
  character(glyph: number): number | undefined;
  /** Whether a glyph with this number exists. */
  has(glyph: number): boolean;
}
export const REPLACEMENT = 0xfffd;
/** The first and last characters of each stretch of Unicode the system's Latin faces cover. */
const COVERED: ReadonlyArray<readonly [number, number]> = Object.entries({
  "0x20": 0x7e,
  "0xa0": 0x17f,
  "0x192": 0x192,
  "0x218": 0x21b,
  "0x2c6": 0x2c7,
  "0x2d8": 0x2dd,
  "0x384": 0x3ce,
  "0x400": 0x45f,
  "0x490": 0x491,
  "0x1e80": 0x1e85,
  "0x2013": 0x2014,
  "0x2018": 0x201e,
  "0x2020": 0x2022,
  "0x2026": 0x2026,
  "0x2030": 0x2030,
  "0x2039": 0x203a,
  "0x2044": 0x2044,
  "0x20ac": 0x20ac,
  "0x2122": 0x2122,
}).map(([first, last]) => [Number(first), last]);
const covers = (character: number): boolean =>
  COVERED.some(([first, last]) => character >= first && character <= last);

/**
 * The files of the system's own faces are not here, so their glyphs are numbered by the character
 * they draw. A glyph number means nothing outside its font.
 */
export const systemGlyphs: Glyphs = {
  glyph: (character) => (covers(character) ? character : 0),
  character: (glyph) => (glyph ? glyph : undefined),
  has: covers,
};

/** The glyphs of a font file, read when first asked for; a font without a cmap has none by character. */
export function installedGlyphs(bytes: Uint8Array): Glyphs {
  const read = (parse: (font: Uint8Array) => Map<number, number>) => {
    let map: Map<number, number> | undefined;
    return (): Map<number, number> => {
      if (map) return map;
      try {
        map = parse(bytes);
      } catch {
        map = new Map();
      }
      return map;
    };
  };
  const forward = read(characterGlyphs),
    backward = read(glyphCharacters);
  const count = fontMetrics(bytes)?.glyphCount;
  return {
    glyph: (character) => forward().get(character) ?? 0,
    character: (glyph) => backward().get(glyph),
    // Without a glyph count, the cmap tells which glyphs there are.
    has: (glyph) => (count === undefined ? backward().has(glyph) : glyph < count),
  };
}

/** Whether a font file maps any character to a glyph. */
export function hasCharacters(bytes: Uint8Array): boolean {
  try {
    return characterGlyphs(bytes).size > 0;
  } catch {
    return false;
  }
}

/** The text that makes canvas draw `glyphs`. */
export function glyphText(glyphs: Glyphs, list: readonly number[]): string {
  return String.fromCodePoint(...list.map((glyph) => glyphs.character(glyph) ?? REPLACEMENT));
}
