import { nameCharacter, standardName, symbolName } from "../../fonts/glyph-names";
import type { Fields } from "../file/objects";

/** What a code of a simple font stands for. */
export interface CodeMeaning {
  readonly name: string | undefined;
  readonly character: number | undefined;
}
export interface Encoding {
  /** Whether the document itself says what the code means. */
  explicit(code: number): boolean;
  meaning(code: number): CodeMeaning;
}
type Meaning = (code: number) => CodeMeaning;

const DINGBATS_OFFSET = 0x26e0;
/** Codes of Zapf Dingbats that Unicode had characters for already. */
const OLD_DINGBATS: ReadonlyMap<string, string> = new Map([
  ["%", "\u260E"],
  ["*", "\u261B"],
  ["+", "\u261E"],
  ["H", "\u2605"],
  ["l", "\u25CF"],
  ["n", "\u25A0"],
  ["s", "\u25B2"],
  ["t", "\u25BC"],
  ["u", "\u25C6"],
  ["w", "\u25D7"],
]);
const SPACE = 0x20;

const named = (name: string | undefined): CodeMeaning => ({
  name,
  character: name === undefined ? undefined : nameCharacter(name),
});
const standard: Meaning = (code) => named(standardName(code));
function charset(label: string): Meaning {
  const decoder = new TextDecoder(label);
  return (code) => ({
    name: undefined,
    character: decoder.decode(Uint8Array.of(code)).codePointAt(0),
  });
}
const windows = charset("windows-1252"),
  macintosh = charset("macintosh");
const BASES: ReadonlyMap<string, Meaning> = new Map([
  ["WinAnsiEncoding", windows],
  ["MacRomanEncoding", macintosh],
  ["StandardEncoding", standard],
]);
function dingbats(code: number): CodeMeaning {
  const letter = String.fromCharCode(code);
  const character =
    code > SPACE ? (OLD_DINGBATS.get(letter)?.charCodeAt(0) ?? code + DINGBATS_OFFSET) : SPACE;
  return { name: undefined, character };
}

/** The meaning of the codes when neither the document nor a font file gives one. */
function builtIn(baseFont: string): Meaning {
  if (/^Symbol/u.test(baseFont)) return (code) => named(symbolName(code));
  if (/Dingbats/u.test(baseFont)) return dingbats;
  return (code) => {
    const found = standard(code);
    return found.name === undefined ? windows(code) : found;
  };
}

export function readEncoding(font: Fields, baseFont: string): Encoding {
  const value = font.get("Encoding"),
    fields = font.fields("Encoding");
  const name = value.kind === "name" ? value.value : fields?.name("BaseEncoding");
  const base = BASES.get(name ?? "") ?? builtIn(baseFont),
    changes = new Map<number, string>();
  let code = 0;
  for (const item of fields?.array("Differences") ?? []) {
    if (item.kind === "integer") code = item.value;
    else if (item.kind === "name") changes.set(code++, item.value);
  }
  return {
    explicit: (at) => changes.has(at) || BASES.has(name ?? ""),
    meaning: (at) => {
      const changed = changes.get(at);
      return changed === undefined ? base(at) : named(changed);
    },
  };
}
export const baseFontName = (font: Fields): string =>
  (font.name("BaseFont") ?? "").replace(/^[A-Z]{6}\+/u, "");
