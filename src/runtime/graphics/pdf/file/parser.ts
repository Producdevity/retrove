import { Char, hexDigit, isDigit, isRegular, isSpace } from "./characters";
import {
  NULL,
  type PdfDictionary,
  type PdfEntries,
  type PdfObject,
  type PdfOperator,
  type PdfReference,
} from "./objects";

const MAX_DEPTH = 64;
const HEX_BITS = 4;
const OCTAL_BITS = 3;
const OCTAL_DIGITS = 3;
const BYTE_MASK = 0xff;
const NUMBER = /^[+-]*(?:\d+\.?\d*|\.\d+)/u;
const INTEGER = /^[+-]?\d+$/u;
const INTEGER_LIMIT = 0x7fff_ffff;
const ESCAPES: ReadonlyMap<string, string> = new Map([
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["b", "\b"],
  ["f", "\f"],
]);
type Parsed = PdfObject | PdfOperator;
/** Marks the end of the array or dictionary being read. */
const isEnd = (object: Parsed | undefined, end: string): boolean =>
  object === undefined || (object.kind === "operator" && object.value === end);

/** The number a word spells, or undefined; doubled signs and trailing garbage are forgiven. */
function parseNumber(word: string): PdfObject | undefined {
  if (INTEGER.test(word)) {
    const value = Number(word);
    return Math.abs(value) <= INTEGER_LIMIT ? { kind: "integer", value } : { kind: "real", value };
  }
  const match = NUMBER.exec(word)?.[0];
  if (!match) return undefined;
  const value = Number(match.replace(/^[+-]*(?=[+-])/u, ""));
  return { kind: "real", value };
}

/** Reads PDF objects and bare words from bytes, never past `end`. */
export class PdfParser {
  constructor(
    readonly bytes: Uint8Array,
    public at = 0,
    /** Whether `1 0 R` is a reference, which content streams do not have. */
    private readonly references = true,
    readonly end = bytes.length,
  ) {}

  private peek(offset = 0): number | undefined {
    const at = this.at + offset;
    return at < this.end ? this.bytes[at] : undefined;
  }
  skipSpace(): void {
    for (;;) {
      const byte = this.peek();
      if (isSpace(byte)) this.at++;
      else if (byte === Char.Percent) {
        while (this.at < this.end && this.peek() !== Char.Newline && this.peek() !== Char.Return)
          this.at++;
      } else return;
    }
  }
  private word(): string {
    const start = this.at;
    while (isRegular(this.peek())) this.at++;
    return String.fromCharCode(...this.bytes.subarray(start, this.at));
  }
  /** The next object or word, or undefined at the end. */
  next(depth = 0): Parsed | undefined {
    this.skipSpace();
    const byte = this.peek();
    if (byte === undefined) return undefined;
    if (depth > MAX_DEPTH) {
      this.at = this.end;
      return undefined;
    }
    switch (byte) {
      case Char.Slash:
        this.at++;
        return { kind: "name", value: this.nameText() };
      case Char.Open:
        return { kind: "string", bytes: this.literal() };
      case Char.OpenBracket:
        this.at++;
        return this.array(depth);
      case Char.Less:
        if (this.peek(1) !== Char.Less) return { kind: "string", bytes: this.hexadecimal() };
        this.at += "<<".length;
        return this.dictionary(depth);
      case Char.Greater:
        this.at += this.peek(1) === Char.Greater ? ">>".length : 1;
        return { kind: "operator", value: ">>" };
      case Char.CloseBracket:
        this.at++;
        return { kind: "operator", value: "]" };
      default:
        return this.bare();
    }
  }
  /** The next object; a bare word or the end counts as null. */
  object(depth = 0): PdfObject {
    const parsed = this.next(depth);
    return parsed && parsed.kind !== "operator" ? parsed : NULL;
  }
  private bare(): Parsed {
    const word = this.word();
    if (!word) {
      this.at++;
      return { kind: "operator", value: String.fromCharCode(this.bytes[this.at - 1] ?? 0) };
    }
    if (word === "true" || word === "false") return { kind: "boolean", value: word === "true" };
    if (word === "null") return NULL;
    const number = parseNumber(word);
    if (!number) return { kind: "operator", value: word };
    if (!this.references || number.kind !== "integer" || number.value < 0) return number;
    return this.reference(number.value) ?? number;
  }
  private reference(number: number): PdfReference | undefined {
    const start = this.at;
    this.skipSpace();
    if (isDigit(this.peek())) {
      const generation = Number(this.word());
      this.skipSpace();
      if (Number.isInteger(generation) && this.word() === "R")
        return { kind: "reference", number, generation };
    }
    this.at = start;
    return undefined;
  }
  private nameText(): string {
    const word = this.word();
    return word.replace(/#([0-9a-fA-F]{2})/gu, (_, hex: string) =>
      String.fromCharCode(Number(`0x${hex}`)),
    );
  }
  private array(depth: number): PdfObject {
    const items: PdfObject[] = [];
    for (let item = this.next(depth + 1); !isEnd(item, "]"); item = this.next(depth + 1))
      if (item && item.kind !== "operator") items.push(item);
      else if (item?.value === ">>") break;
    return { kind: "array", items };
  }
  private dictionary(depth: number): PdfDictionary {
    const entries: PdfEntries = new Map();
    for (let key = this.next(depth + 1); !isEnd(key, ">>"); key = this.next(depth + 1)) {
      if (key?.kind !== "name") continue;
      const value = this.next(depth + 1);
      if (isEnd(value, ">>")) break;
      if (value && value.kind !== "operator" && value.kind !== "null")
        entries.set(key.value, value);
    }
    return { kind: "dictionary", entries };
  }
  private hexadecimal(): Uint8Array {
    this.at++;
    const digits: number[] = [];
    for (; this.at < this.end && this.peek() !== Char.Greater; this.at++) {
      const digit = hexDigit(this.peek());
      if (digit >= 0) digits.push(digit);
    }
    this.at++;
    return Uint8Array.from(
      { length: Math.ceil(digits.length / "ff".length) },
      (_, index) =>
        ((digits[index * "ff".length] ?? 0) << HEX_BITS) | (digits[index * "ff".length + 1] ?? 0),
    );
  }
  private literal(): Uint8Array {
    this.at++;
    const bytes: number[] = [];
    for (let nested = 0; this.at < this.end;) {
      const byte = this.bytes[this.at++] ?? 0;
      if (byte === Char.Backslash) {
        this.escape(bytes);
        continue;
      }
      if (byte === Char.Open) nested++;
      if (byte === Char.Close && nested-- === 0) break;
      if (byte === Char.Return) {
        if (this.peek() === Char.Newline) this.at++;
        bytes.push(Char.Newline);
      } else bytes.push(byte);
    }
    return Uint8Array.from(bytes);
  }
  private escape(bytes: number[]): void {
    const byte = this.peek();
    if (byte === undefined) return;
    if (byte >= Char.Zero && byte <= Char.Seven) {
      let value = 0;
      for (let count = 0; count < OCTAL_DIGITS; count++) {
        const digit = this.peek();
        if (digit === undefined || digit < Char.Zero || digit > Char.Seven) break;
        value = (value << OCTAL_BITS) | (digit - Char.Zero);
        this.at++;
      }
      bytes.push(value & BYTE_MASK);
      return;
    }
    this.at++;
    if (byte === Char.Return) {
      if (this.peek() === Char.Newline) this.at++;
    } else if (byte !== Char.Newline)
      bytes.push(ESCAPES.get(String.fromCharCode(byte))?.charCodeAt(0) ?? byte);
  }
}
