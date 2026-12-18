export const UNICODE_CHARACTER_LIMIT = 0x110000;
const PLANE_SIZE = 0x10000;
const SURROGATE_START = 0xd800;
const SURROGATE_END = 0xdfff;
const DECIMAL_RADIX = 10;
const DECIMAL_ZEROES = "0٠۰߀०০੦૦୦௦౦೦൦෦๐໐༠၀႐០᠐᥆᧐᪀᪐᭐᮰᱀᱐꘠꣐꤀꧐꧰꩐꯰０";

export function decimalValue(character: string): number | undefined {
  const code = character.charCodeAt(0);
  for (const zero of DECIMAL_ZEROES) {
    const digit = code - zero.charCodeAt(0);
    if (digit >= 0 && digit < DECIMAL_RADIX) return digit;
  }
  return undefined;
}

export class CharacterSet {
  constructor(private readonly predicate: (character: string) => boolean) {}
  contains(character: string): boolean {
    return character.length > 0 && this.predicate(character);
  }
  inverted(): CharacterSet {
    return new CharacterSet((character) => !this.contains(character));
  }
  union(other: CharacterSet): CharacterSet {
    return new CharacterSet((character) => this.contains(character) || other.contains(character));
  }
  intersection(other: CharacterSet): CharacterSet {
    return new CharacterSet((character) => this.contains(character) && other.contains(character));
  }
  subtract(other: CharacterSet): CharacterSet {
    return new CharacterSet((character) => this.contains(character) && !other.contains(character));
  }
  static range(location: number, length: number): CharacterSet {
    if (
      !Number.isInteger(location) ||
      !Number.isInteger(length) ||
      location < 0 ||
      length < 0 ||
      location + length > UNICODE_CHARACTER_LIMIT
    )
      throw new Error("NSCharacterSet range exceeds Unicode character space.");
    return new CharacterSet((character) => {
      const code = character.codePointAt(0);
      return code !== undefined && code >= location && code < location + length;
    });
  }
  static characters(value: string): CharacterSet {
    const characters = new Set(value);
    return new CharacterSet((character) => characters.has(character));
  }
  static decimal(): CharacterSet {
    return new CharacterSet((character) => decimalValue(character) !== undefined);
  }
  static whitespace(): CharacterSet {
    return new CharacterSet((character) => /[\t\p{Zs}\u200B]/u.test(character));
  }
  static whitespaceAndNewline(): CharacterSet {
    return new CharacterSet((character) =>
      /[\t-\r\p{Zs}\u0085\u200B\u2028\u2029]/u.test(character),
    );
  }
  static newline(): CharacterSet {
    return CharacterSet.matching(/[\n-\r\u0085\u2028\u2029]/u);
  }
  static control(): CharacterSet {
    return CharacterSet.matching(/[\p{Cc}\p{Cf}]/u);
  }
  static alphanumeric(): CharacterSet {
    return CharacterSet.matching(/[\p{L}\p{M}\p{N}]/u);
  }
  static letters(): CharacterSet {
    return CharacterSet.matching(/[\p{L}\p{M}]/u);
  }
  static punctuation(): CharacterSet {
    return CharacterSet.matching(/\p{P}/u);
  }
  private static matching(pattern: RegExp): CharacterSet {
    return new CharacterSet((character) => pattern.test(character));
  }
  static capitalized(): CharacterSet {
    return CharacterSet.matching(/\p{Lt}/u);
  }
  static lowercase(): CharacterSet {
    return CharacterSet.matching(/\p{Ll}/u);
  }
  static uppercase(): CharacterSet {
    return CharacterSet.matching(/\p{Lu}/u);
  }
  static symbols(): CharacterSet {
    return CharacterSet.matching(/\p{S}/u);
  }
  static illegal(): CharacterSet {
    return CharacterSet.matching(/[\p{Cn}\p{Co}\p{Cs}]/u);
  }
  static nonBase(): CharacterSet {
    return CharacterSet.matching(/\p{M}/u);
  }
  static decomposable(): CharacterSet {
    return new CharacterSet((character) => character.normalize("NFD") !== character);
  }
  /** ASCII letters and digits plus `extra`, the shape of every NSURL component set. */
  static urlComponent(extra: string): CharacterSet {
    return CharacterSet.matching(/[A-Za-z0-9]/u).union(CharacterSet.characters(extra));
  }
  /** Whether every Unicode scalar of `other` is also a member. */
  isSupersetOf(other: CharacterSet): boolean {
    for (let code = 0; code < UNICODE_CHARACTER_LIMIT; code++) {
      if (code === SURROGATE_START) code = SURROGATE_END + 1;
      const character = String.fromCodePoint(code);
      if (other.contains(character) && !this.contains(character)) return false;
    }
    return true;
  }
  hasMemberInPlane(plane: number): boolean {
    const start = plane * PLANE_SIZE;
    for (let code = start; code < Math.min(start + PLANE_SIZE, UNICODE_CHARACTER_LIMIT); code++)
      if (code < SURROGATE_START || code > SURROGATE_END)
        if (this.contains(String.fromCodePoint(code))) return true;
    return false;
  }
  static empty(): CharacterSet {
    return new CharacterSet(() => false);
  }
}
