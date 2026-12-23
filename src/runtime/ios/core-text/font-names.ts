import { type Face } from "../../graphics/core-text/faces";
import { styleName } from "../uikit/font-matching";
import { fileOf } from "./font-file";

const FAMILY = "CTFontFamilyName";
const STYLE = "CTFontSubFamilyName";
const FULL = "CTFontFullName";
const POST_SCRIPT = "CTFontPostScriptName";
/** The number of each kCTFont…NameKey in the name table. */
const NAME_IDS: ReadonlyMap<string, number> = new Map(
  Object.entries({
    CTFontCopyrightName: 0,
    [FAMILY]: 1,
    [STYLE]: 2,
    CTFontUniqueName: 3,
    [FULL]: 4,
    CTFontVersionName: 5,
    [POST_SCRIPT]: 6,
    CTFontTrademarkName: 7,
    CTFontManufacturerName: 8,
    CTFontDesignerName: 9,
    CTFontDescriptionName: 10,
    CTFontVendorURLName: 11,
    CTFontDesignerURLName: 12,
    CTFontLicenseNameName: 13,
    CTFontLicenseURLName: 14,
    CTFontSampleTextName: 19,
    CTFontPostScriptCIDName: 20,
  }),
);
/** A name of a font; the system's own faces only know the names that find them. */
export function faceNameFor(face: Face, key: string): string | undefined {
  const file = fileOf(face),
    id = NAME_IDS.get(key);
  if (id === undefined) return undefined;
  const written = file?.name(id);
  if (written !== undefined) return written;
  return new Map([
    [FAMILY, face.family],
    [STYLE, styleName(face)],
    [FULL, face.fullName],
    [POST_SCRIPT, face.postScript],
  ]).get(key);
}

/** The glyph names of ASCII that are not a letter, by character. */
const PUNCTUATION: ReadonlyMap<string, string> = new Map(
  Object.entries({
    ...{ " ": "space", "!": "exclam", '"': "quotedbl", "#": "numbersign", $: "dollar" },
    ...{ "%": "percent", "&": "ampersand", "'": "quotesingle", "(": "parenleft" },
    ...{ ")": "parenright", "*": "asterisk", "+": "plus", ",": "comma", "-": "hyphen" },
    ...{ ".": "period", "/": "slash", ":": "colon", ";": "semicolon", "<": "less" },
    ...{ "=": "equal", ">": "greater", "?": "question", "@": "at", "[": "bracketleft" },
    ...{ "\\": "backslash", "]": "bracketright", "^": "asciicircum", _: "underscore" },
    ...{ "`": "grave", "{": "braceleft", "|": "bar", "}": "braceright", "~": "asciitilde" },
    ...{ 0: "zero", 1: "one", 2: "two", 3: "three", 4: "four", 5: "five", 6: "six" },
    ...{ 7: "seven", 8: "eight", 9: "nine" },
  }),
);
const BY_NAME = new Map([...PUNCTUATION].map(([character, name]) => [name, character]));
const LETTER = /^[A-Za-z]$/;
const UNICODE_NAME = /^uni([0-9A-F]{4})$/;
const HEXADECIMAL = 16;
const CODE_DIGITS = 4;

/** The name of the glyph of a character: its own for ASCII, uniXXXX for the others. */
export function characterName(code: number): string {
  const character = String.fromCodePoint(code);
  if (LETTER.test(character)) return character;
  return (
    PUNCTUATION.get(character) ??
    `uni${code.toString(HEXADECIMAL).toUpperCase().padStart(CODE_DIGITS, "0")}`
  );
}
function namedCharacter(name: string): number | undefined {
  const digits = UNICODE_NAME.exec(name)?.[1];
  if (digits) return Number.parseInt(digits, HEXADECIMAL);
  return (LETTER.test(name) ? name : BY_NAME.get(name))?.codePointAt(0);
}

export function glyphName(face: Face, glyph: number): string | undefined {
  if (!face.glyphs.has(glyph)) return undefined;
  const label = fileOf(face)?.labels()[glyph];
  if (label && "name" in label && label.name) return label.name;
  const character = label && "character" in label ? label.character : face.glyphs.character(glyph);
  if (character !== undefined) return characterName(character);
  return glyph ? undefined : ".notdef";
}
/** The glyph with a name, 0 when the face has none. */
export function namedGlyph(face: Face, name: string): number {
  const labels = fileOf(face)?.labels() ?? [],
    character = namedCharacter(name);
  const found = labels.findIndex((label) =>
    "name" in label ? label.name === name : label.character === character,
  );
  return found >= 0 ? found : character === undefined ? 0 : face.glyphs.glyph(character);
}
