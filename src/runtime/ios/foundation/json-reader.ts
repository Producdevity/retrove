const MAX_DEPTH = 512;
const HEX_RADIX = 16;
const HEX_DIGITS = 4;
const ESCAPE_PREFIX = 2;
const FIRST_PRINTABLE = 0x20;
const HIGH_SURROGATE_FIRST = 0xd800;
const LOW_SURROGATE_FIRST = 0xdc00;
const LOW_SURROGATE_LAST = 0xdfff;
const INT64_MINIMUM = -0x8000_0000_0000_0000n;
const UINT64_MAXIMUM = 0xffff_ffff_ffff_ffffn;
const NUMBER = /-?(?:0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/y;
const HEX = /[0-9a-fA-F]{4}/y;
const WHITESPACE = new Set([" ", "\t", "\n", "\r"]);
const ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};
export const JsonProblem = {
  NoValue: "No value.",
  InvalidValue: "Invalid value",
  BadObject: "Badly formed object",
  BadArray: "Badly formed array",
  Unterminated: "Unterminated string",
  Control: "Unescaped control character",
  BadEscape: "Invalid escape sequence",
  BadUnicode: "Invalid unicode escape sequence",
  Nesting: "Too many nested arrays or dictionaries",
  OutOfRange: "Number out of range",
  Trailing: "Garbage after JSON value",
} as const;

export interface JsonNumber {
  readonly kind: "number";
  readonly value: number | bigint;
  /** Written without a fraction or exponent. */
  readonly integer: boolean;
}
export interface JsonArray {
  readonly kind: "array";
  readonly items: JsonValue[];
}
export interface JsonObject {
  readonly kind: "object";
  readonly entries: [string, JsonValue][];
}
export type JsonValue = null | boolean | string | JsonNumber | JsonArray | JsonObject;

export const isJsonContainer = (value: JsonValue): value is JsonArray | JsonObject =>
  typeof value === "object" &&
  value !== null &&
  (value.kind === "array" || value.kind === "object");

export class JsonSyntaxError extends Error {
  constructor(
    readonly problem: string,
    readonly index: number,
  ) {
    super(`${problem} around character ${index}.`);
  }
}

function numberValue(literal: string, integer: boolean, index: number): JsonNumber {
  if (integer && literal !== "-0") {
    const exact = Number(literal);
    if (Number.isSafeInteger(exact)) return { kind: "number", value: exact, integer };
    const wide = BigInt(literal);
    if (wide >= INT64_MINIMUM && wide <= UINT64_MAXIMUM)
      return { kind: "number", value: wide, integer };
  }
  const value = Number(literal);
  if (!Number.isFinite(value)) throw new JsonSyntaxError(JsonProblem.OutOfRange, index);
  return { kind: "number", value, integer: false };
}

class Reader {
  private index = 0;
  constructor(private readonly text: string) {}

  document(): JsonValue {
    this.skipSpace();
    if (this.index >= this.text.length) throw new JsonSyntaxError(JsonProblem.NoValue, 0);
    const value = this.value(0);
    this.skipSpace();
    if (this.index < this.text.length) throw new JsonSyntaxError(JsonProblem.Trailing, this.index);
    return value;
  }

  private skipSpace(): void {
    while (WHITESPACE.has(this.text.charAt(this.index))) this.index++;
  }

  private fail(problem: string): never {
    throw new JsonSyntaxError(problem, this.index);
  }

  private value(depth: number): JsonValue {
    const next = this.text.charAt(this.index);
    if (next === "{") return this.object(depth + 1);
    if (next === "[") return this.array(depth + 1);
    if (next === '"') return this.string();
    for (const [word, value] of [
      ["true", true],
      ["false", false],
      ["null", null],
    ] as const) {
      if (this.text.startsWith(word, this.index)) {
        this.index += word.length;
        return value;
      }
    }
    NUMBER.lastIndex = this.index;
    const match = NUMBER.exec(this.text);
    if (!match) return this.fail(JsonProblem.InvalidValue);
    const [literal = "", fraction, exponent] = match;
    const start = this.index;
    this.index += literal.length;
    return numberValue(literal, !fraction && !exponent, start);
  }

  private enter(depth: number): void {
    if (depth > MAX_DEPTH) this.fail(JsonProblem.Nesting);
    this.index++;
    this.skipSpace();
  }

  private array(depth: number): JsonArray {
    this.enter(depth);
    const items: JsonValue[] = [];
    if (this.text.charAt(this.index) === "]") {
      this.index++;
      return { kind: "array", items };
    }
    for (;;) {
      items.push(this.value(depth));
      this.skipSpace();
      const next = this.text.charAt(this.index);
      if (next !== "," && next !== "]") return this.fail(JsonProblem.BadArray);
      this.index++;
      if (next === "]") return { kind: "array", items };
      this.skipSpace();
    }
  }

  private object(depth: number): JsonObject {
    this.enter(depth);
    const entries: [string, JsonValue][] = [];
    if (this.text.charAt(this.index) === "}") {
      this.index++;
      return { kind: "object", entries };
    }
    for (;;) {
      if (this.text.charAt(this.index) !== '"') return this.fail(JsonProblem.BadObject);
      const key = this.string();
      this.skipSpace();
      if (this.text.charAt(this.index) !== ":") return this.fail(JsonProblem.BadObject);
      this.index++;
      this.skipSpace();
      entries.push([key, this.value(depth)]);
      this.skipSpace();
      const next = this.text.charAt(this.index);
      if (next !== "," && next !== "}") return this.fail(JsonProblem.BadObject);
      this.index++;
      if (next === "}") return { kind: "object", entries };
      this.skipSpace();
    }
  }

  private string(): string {
    this.index++;
    let result = "";
    for (;;) {
      if (this.index >= this.text.length) return this.fail(JsonProblem.Unterminated);
      const char = this.text.charAt(this.index);
      if (char === '"') {
        this.index++;
        return result;
      }
      if (char.charCodeAt(0) < FIRST_PRINTABLE) return this.fail(JsonProblem.Control);
      if (char !== "\\") {
        result += char;
        this.index++;
        continue;
      }
      result += this.escape();
    }
  }

  private escape(): string {
    const letter = this.text.charAt(this.index + 1);
    if (letter !== "u") {
      const plain = ESCAPES[letter];
      if (plain === undefined) return this.fail(JsonProblem.BadEscape);
      this.index += ESCAPE_PREFIX;
      return plain;
    }
    const unit = this.hex(this.index + ESCAPE_PREFIX);
    const isHigh = unit >= HIGH_SURROGATE_FIRST && unit < LOW_SURROGATE_FIRST;
    const isLow = unit >= LOW_SURROGATE_FIRST && unit <= LOW_SURROGATE_LAST;
    if (isLow) return this.fail(JsonProblem.BadUnicode);
    this.index += ESCAPE_PREFIX + HEX_DIGITS;
    if (!isHigh) return String.fromCharCode(unit);
    if (!this.text.startsWith("\\u", this.index)) return this.fail(JsonProblem.BadUnicode);
    const low = this.hex(this.index + ESCAPE_PREFIX);
    if (low < LOW_SURROGATE_FIRST || low > LOW_SURROGATE_LAST)
      return this.fail(JsonProblem.BadUnicode);
    this.index += ESCAPE_PREFIX + HEX_DIGITS;
    return String.fromCharCode(unit, low);
  }

  private hex(at: number): number {
    HEX.lastIndex = at;
    const match = HEX.exec(this.text);
    if (!match) return this.fail(JsonProblem.BadUnicode);
    return Number.parseInt(match[0], HEX_RADIX);
  }
}

/** Parses RFC 8259 text, keeping whether a number was written as an integer. */
export function parseJson(text: string): JsonValue {
  return new Reader(text).document();
}
