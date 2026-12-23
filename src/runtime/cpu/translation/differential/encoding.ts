import type { Random } from "./random";

const HEX = 16;
/** One in this many generated fields is all zeros or all ones, where encodings have special meanings. */
const EDGE = 5;
const REGISTER_BITS = 4;
const PC = 15;
const SP = 13;
const ALWAYS = 14;
const RADIX = 2;
export const powerOfTwo = (exponent: number): number => RADIX ** exponent;

/** Field values of one generated instruction, by the pattern's letters. */
export type Fields = Readonly<Record<string, number>>;

interface FieldPlace {
  readonly letter: string;
  readonly positions: readonly number[];
}

/** An instruction layout: `0` and `1` are fixed bits, a letter's bits form one field, `_` separates. */
export class Encoding {
  readonly bits: number;
  readonly #fixed: number;
  readonly #places: readonly FieldPlace[];
  constructor(readonly pattern: string) {
    const text = pattern.replace(/[ _]/g, "");
    this.bits = text.length;
    let fixed = 0;
    const places = new Map<string, number[]>();
    Array.from(text).forEach((mark, index) => {
      const position = text.length - 1 - index;
      if (mark === "1") fixed += powerOfTwo(position);
      else if (mark !== "0") places.set(mark, [...(places.get(mark) ?? []), position]);
    });
    this.#fixed = fixed;
    this.#places = [...places].map(([letter, positions]) => ({ letter, positions }));
  }
  width(letter: string): number {
    return this.#places.find((place) => place.letter === letter)?.positions.length ?? 0;
  }
  /** Draws every field; `registers` letters avoid the PC, and the SP too when `plain`. */
  draw(random: Random, registers: string, plain: boolean): Fields {
    const fields: Record<string, number> = {};
    for (const { letter, positions } of this.#places) {
      const limit = powerOfTwo(positions.length);
      if (letter === "c" && positions.length === REGISTER_BITS)
        fields[letter] = random.coin() ? ALWAYS : random.below(ALWAYS);
      else if (registers.includes(letter) && positions.length === REGISTER_BITS) {
        let register = random.below(PC);
        while (plain && register === SP) register = random.below(PC);
        fields[letter] = register;
      } else if (random.chance(EDGE)) fields[letter] = random.coin() ? 0 : limit - 1;
      else fields[letter] = random.below(limit);
    }
    return fields;
  }
  /** The instruction word; a 32-bit Thumb pattern lists the first halfword first. */
  encode(fields: Fields): number {
    let word = this.#fixed;
    for (const { letter, positions } of this.#places)
      positions.forEach((position, index) => {
        const bit = ((fields[letter] ?? 0) >>> (positions.length - 1 - index)) & 1;
        word += bit * powerOfTwo(position);
      });
    return word;
  }
}

export const hex = (value: number): string => "0x" + (value >>> 0).toString(HEX);
