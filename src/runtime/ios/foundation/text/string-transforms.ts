import { TRANSFORMS, transformText, type Transform } from "../core-foundation/core-symbols";
import {
  fullwidthToHalfwidth,
  halfwidthToFullwidth,
  hiraganaToKatakana,
  katakanaToHiragana,
} from "./kana-transforms";

const HEX = 16;
const MAX_CODE_POINT = 0x10ffff;
/** Marks of known combining classes that show where another mark sorts during normalization. */
const Probe = { Overlay: "\u0334", Voicing: "\u3099", Point: "\u05b0", Iota: "\u0345" } as const;
const NOT_OVERLAY = "\u0338";
const reorders = (first: string, second: string): boolean =>
  `${first}${second}`.normalize("NFD") !== `${first}${second}`;
/** The marks ICU's StripDiacritics removes: diacritics other than viramas, voicing marks and unordered ones. */
function isStripped(mark: string): boolean {
  if (mark === NOT_OVERLAY || mark === Probe.Voicing || mark === "\u309a") return false;
  const ordered = reorders(mark, Probe.Overlay) || reorders(Probe.Iota, mark);
  const virama = reorders(mark, Probe.Voicing) && reorders(Probe.Point, mark);
  return ordered && !virama;
}
const strip = (text: string, removed: (mark: string) => boolean, marks: RegExp): string =>
  text
    .normalize("NFD")
    .replace(marks, (mark) => (removed(mark) ? "" : mark))
    .normalize("NFC");
const toXmlHex = (text: string): string =>
  Array.from(text, (character) =>
    /[ -~]/u.test(character)
      ? character
      : `&#x${(character.codePointAt(0) ?? 0).toString(HEX).toUpperCase()};`,
  ).join("");
const fromXmlHex = (text: string): string =>
  text.replace(/&#x([\da-f]{1,6});/giu, (source, digits: string) => {
    const code = Number.parseInt(digits, HEX);
    return code <= MAX_CODE_POINT ? String.fromCodePoint(code) : source;
  });

type Direction = (text: string) => string;
/** Each transform's forward and reverse rules; ICU normalizes when a removal runs in reverse. */
const RULES: Partial<Record<Transform, readonly [forward: Direction, reverse: Direction]>> = {
  StripCombiningMarks: [
    (text) => strip(text, () => true, /\p{Mn}/gu),
    (text) => text.normalize("NFC"),
  ],
  StripDiacritics: [
    (text) => strip(text, isStripped, /(?=\p{Diacritic})\p{Mn}/gu),
    (text) => text.normalize("NFC"),
  ],
  FullwidthHalfwidth: [fullwidthToHalfwidth, halfwidthToFullwidth],
  HiraganaKatakana: [hiraganaToKatakana, katakanaToHiragana],
  ToXMLHex: [toXmlHex, fromXmlHex],
};
const OTHER_SCRIPTS = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;

/** Applies a CFStringTransform; throws for one whose rules need ICU's transliteration data. */
export function transformString(text: string, identifier: string, reverse: boolean): string {
  const transform = TRANSFORMS.find((name) => transformText(name) === identifier);
  const rules = transform && RULES[transform];
  if (rules) return rules[reverse ? 1 : 0](text);
  if (transform === "ToLatin" && !reverse && !OTHER_SCRIPTS.test(text)) return text;
  throw new Error(`CFStringTransform ${identifier} is not implemented for this text.`);
}
