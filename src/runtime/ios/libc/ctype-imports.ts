import type { GuestArguments } from "../objc/host";
import { RuneFlag, asciiLower, asciiUpper, runeFlags } from "./rune-locale";

const HEX_VALUE_MASK = 0xff;
const ASCII_MASK = 0x7f;

type CharacterImport = (a: GuestArguments) => number;

/** The classes wctype names, and the is and isw functions for them. */
export const CHARACTER_CLASSES: readonly (readonly [string, number])[] = [
  ["alnum", RuneFlag.Alpha | RuneFlag.Digit],
  ["alpha", RuneFlag.Alpha],
  ["blank", RuneFlag.Blank],
  ["cntrl", RuneFlag.Control],
  ["digit", RuneFlag.Digit],
  ["graph", RuneFlag.Graphic],
  ["lower", RuneFlag.Lower],
  ["print", RuneFlag.Print],
  ["punct", RuneFlag.Punctuation],
  ["space", RuneFlag.Space],
  ["upper", RuneFlag.Upper],
  ["xdigit", RuneFlag.Hex],
  ["ideogram", RuneFlag.Ideogram],
  ["special", RuneFlag.Special],
  ["phonogram", RuneFlag.Phonogram],
  ["rune", RuneFlag.Any],
];

/** ctype.h and wctype.h functions of the C locale, which classifies only ASCII. */
export function ctypeImports(): Record<string, CharacterImport> {
  const funcs: Record<string, CharacterImport> = {};
  for (const [name, mask] of CHARACTER_CLASSES) {
    const test: CharacterImport = (a) => Number((runeFlags(a(0) | 0) & mask) !== 0);
    funcs[`_is${name}`] = test;
    funcs[`_isw${name}`] = test;
  }
  const isNumber: CharacterImport = (a) => Number((runeFlags(a(0) | 0) & RuneFlag.Digit) !== 0);
  const isHex: CharacterImport = (a) => Number((runeFlags(a(0) | 0) & RuneFlag.Hex) !== 0);
  const isAscii: CharacterImport = (a) => Number(((a(0) | 0) & ~ASCII_MASK) === 0);
  funcs["_isnumber"] = isNumber;
  funcs["_iswnumber"] = isNumber;
  funcs["_ishexnumber"] = isHex;
  funcs["_iswhexnumber"] = isHex;
  funcs["_isascii"] = isAscii;
  funcs["_iswascii"] = isAscii;
  funcs["_toascii"] = (a) => a(0) & ASCII_MASK;
  funcs["_tolower"] = (a) => asciiLower(a(0) | 0);
  funcs["_toupper"] = (a) => asciiUpper(a(0) | 0);
  funcs["_towlower"] = funcs["_tolower"];
  funcs["_towupper"] = funcs["_toupper"];
  funcs["_digittoint"] = (a) => {
    const flags = runeFlags(a(0) | 0);
    return flags & RuneFlag.Hex ? flags & HEX_VALUE_MASK : 0;
  };
  return funcs;
}
