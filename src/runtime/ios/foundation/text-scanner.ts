import { CharacterSet, decimalValue } from "./character-set";
import {
  hexFloat,
  hexLongLong,
  signedLongLong,
  unsignedLongLong,
  type Parser,
} from "./wide-numbers";
const INT32_MAX = 0x7fffffff;
const INT32_MIN_MAGNITUDE = 0x80000000;
const DECIMAL_RADIX = 10;
const HEX_RADIX = 16;
const UINT32_MAX = 0xffffffff;
const HEX_PREFIX_LENGTH = 2;
export const PLAIN_SEPARATOR = ".";
const escaped = (text: string) => text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
const numberPattern = (separator: string) =>
  new RegExp(
    `^[+-]?(?:\\d+(?:${escaped(separator)})?\\d*|${escaped(separator)}\\d+)(?:[eE][+-]?\\d+)?`,
    "u",
  );

export class TextScanner {
  private position = 0;
  skipped = CharacterSet.whitespaceAndNewline();
  caseSensitive = false;
  #separator = PLAIN_SEPARATOR;
  #pattern = numberPattern(PLAIN_SEPARATOR);
  constructor(readonly source: string) {}
  get location(): number {
    return this.position;
  }
  set location(value: number) {
    if (!Number.isInteger(value) || value < 0 || value > this.source.length)
      throw new Error("Scanner location is outside its string.");
    this.position = value;
  }
  get atEnd(): boolean {
    return this.skip(this.position) === this.source.length;
  }

  integer(): number | null {
    let cursor = this.skip(this.position);
    const sign = this.source.charAt(cursor);
    const negative = sign === "-";
    if (negative || sign === "+") cursor = this.skip(cursor + 1);
    const start = cursor;
    const limit = negative ? INT32_MIN_MAGNITUDE : INT32_MAX;
    let magnitude = 0;
    while (cursor < this.source.length) {
      const digit = decimalValue(this.source.charAt(cursor));
      if (digit === undefined) break;
      magnitude = Math.min(limit, magnitude * DECIMAL_RADIX + digit);
      cursor++;
    }
    if (cursor === start) return null;
    this.position = cursor;
    return negative ? -magnitude : magnitude;
  }

  /** The character that separates the fraction in numbers read as floating point. */
  set decimalSeparator(value: string) {
    this.#separator = value;
    this.#pattern = numberPattern(value);
  }

  /** A floating point literal, consumed, with its separator written as ".". */
  decimalText(): string | null {
    const start = this.skip(this.position);
    const match = this.#pattern.exec(this.source.slice(start));
    if (!match) return null;
    this.position = start + match[0].length;
    return match[0].replace(this.#separator, PLAIN_SEPARATOR);
  }

  decimal(): number | null {
    const text = this.decimalText();
    return text === null ? null : Number(text);
  }

  longLong(): bigint | null {
    return this.take(signedLongLong);
  }
  unsignedLongLong(): bigint | null {
    return this.take(unsignedLongLong);
  }
  hexLongLong(): bigint | null {
    return this.take(hexLongLong);
  }
  hexFloat(): number | null {
    return this.take(hexFloat);
  }

  hexInteger(): number | null {
    let cursor = this.skip(this.position);
    if (/^0[xX][0-9a-fA-F]/.test(this.source.slice(cursor))) cursor += HEX_PREFIX_LENGTH;
    const start = cursor;
    let magnitude = 0;
    while (cursor < this.source.length && /^[0-9a-fA-F]$/.test(this.source.charAt(cursor))) {
      magnitude = Math.min(
        UINT32_MAX,
        magnitude * HEX_RADIX + Number.parseInt(this.source.charAt(cursor), HEX_RADIX),
      );
      cursor++;
    }
    if (cursor === start) return null;
    this.position = cursor;
    return magnitude;
  }

  characters(set: CharacterSet, invert = false): string | null {
    const start = this.skip(this.position);
    let end = start;
    while (end < this.source.length && set.contains(this.source.charAt(end)) !== invert) end++;
    if (end === start) return null;
    this.position = end;
    return this.source.slice(start, end);
  }

  string(value: string): string | null {
    const start = this.skip(this.position);
    if (!value.length || !this.matches(start, value)) return null;
    this.position = start + value.length;
    return this.source.slice(start, this.position);
  }

  upToString(value: string): string | null {
    const start = this.skip(this.position);
    let end = start;
    if (!value.length) return null;
    while (end < this.source.length && !this.matches(end, value)) end++;
    if (end === start) return null;
    this.position = end;
    return this.source.slice(start, end);
  }

  private take<T>(parse: Parser<T>): T | null {
    const result = parse(this.source, this.skip(this.position), (at) => this.skip(at));
    if (!result) return null;
    this.position = result.end;
    return result.value;
  }
  private matches(at: number, value: string): boolean {
    const candidate = this.source.slice(at, at + value.length);
    return this.caseSensitive
      ? candidate === value
      : candidate.toLowerCase() === value.toLowerCase();
  }
  private skip(at: number): number {
    while (at < this.source.length && this.skipped.contains(this.source.charAt(at))) at++;
    return at;
  }
}
