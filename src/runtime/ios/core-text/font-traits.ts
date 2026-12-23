import { FontTrait, type Face } from "../../graphics/core-text/faces";
import { fileOf } from "./font-file";

/** Weights from -1 to 1, 0 being regular, by a word of the PostScript name; the longest come first. */
const WEIGHTS = Object.entries({
  ultralight: -0.8,
  thin: -0.6,
  light: -0.4,
  medium: 0.23,
  semibold: 0.3,
  demibold: 0.3,
});
const BOLD_WEIGHT = 0.4;
/** kCTFontTraitCondensed, and the width of a condensed face from -1 to 1. */
const CONDENSED = 64;
const CONDENSED_WIDTH = -0.2;
/** What the system's slanted faces lean by, and the angle that counts as 1. */
const SYSTEM_SLANT = -12;
const FULL_SLANT = 30;

/** In degrees, negative when the face leans to the right. */
export function slantAngle(face: Face): number {
  const file = fileOf(face);
  return file ? file.slant : face.traits & FontTrait.Italic ? SYSTEM_SLANT : 0;
}
export function normalizedTraits(face: Face): { weight: number; width: number; slant: number } {
  const name = face.postScript.toLowerCase(),
    named = WEIGHTS.find(([word]) => name.includes(word))?.[1];
  return {
    weight: face.traits & FontTrait.Bold ? BOLD_WEIGHT : (named ?? 0),
    width: face.traits & CONDENSED ? CONDENSED_WIDTH : 0,
    slant: -slantAngle(face) / FULL_SLANT || 0,
  };
}
