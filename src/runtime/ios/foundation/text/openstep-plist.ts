import { MAX_PLIST_DEPTH, plistDictionary } from "../../../formats/plist/values";
import type { PlistValue } from "../../../formats/plist/values";
import { stringLiteral } from "../localized-strings";

const WHITESPACE = /\s/u;
const UNQUOTED = /[A-Za-z0-9_$+/:.\-\\]/u;
const HEX_DIGIT = /[0-9a-fA-F]/u;
const HEX_RADIX = 16;
const HEX_DIGITS_PER_BYTE = 2;
const COMMENT_MARKER_LENGTH = 2;
const QUOTE = '"';

class OpenStepReader {
  private at = 0;
  constructor(private readonly source: string) {}

  parse(): PlistValue {
    const result = this.value(0);
    this.skip();
    if (this.at < this.source.length) this.fail(`'${this.peek()}' after the property list`);
    return result;
  }
  private peek(): string {
    return this.source.charAt(this.at);
  }
  private fail(what: string): never {
    throw new Error(`Unexpected ${what} at character ${this.at}`);
  }
  private skip(): void {
    for (;;) {
      while (this.at < this.source.length && WHITESPACE.test(this.peek())) this.at++;
      if (this.source.startsWith("//", this.at)) {
        while (this.at < this.source.length && this.peek() !== "\n") this.at++;
      } else if (this.source.startsWith("/*", this.at)) {
        const end = this.source.indexOf("*/", this.at + COMMENT_MARKER_LENGTH);
        if (end < 0) this.fail("end of comment");
        this.at = end + COMMENT_MARKER_LENGTH;
      } else return;
    }
  }
  private expect(character: string): void {
    this.skip();
    if (this.peek() !== character) this.fail(`'${this.peek()}', expected '${character}'`);
    this.at++;
  }
  private text(): string {
    this.skip();
    const start = this.at;
    if (this.peek() === QUOTE) {
      this.at++;
      while (this.at < this.source.length && this.peek() !== QUOTE)
        this.at += this.peek() === "\\" ? COMMENT_MARKER_LENGTH : 1;
      if (this.at >= this.source.length) this.fail("end of string");
      return stringLiteral(this.source.slice(start, ++this.at));
    }
    while (this.at < this.source.length && UNQUOTED.test(this.peek())) this.at++;
    if (this.at === start) this.fail(`'${this.peek()}'`);
    return this.source.slice(start, this.at);
  }
  private data(): Uint8Array {
    const digits: string[] = [];
    for (this.at++; this.at < this.source.length && this.peek() !== ">"; this.at++) {
      if (HEX_DIGIT.test(this.peek())) digits.push(this.peek());
      else if (!WHITESPACE.test(this.peek())) this.fail("character in data");
    }
    this.expect(">");
    if (digits.length % HEX_DIGITS_PER_BYTE) this.fail("odd number of hex digits");
    return Uint8Array.from({ length: digits.length / HEX_DIGITS_PER_BYTE }, (_, index) =>
      Number.parseInt(
        digits.slice(index * HEX_DIGITS_PER_BYTE, (index + 1) * HEX_DIGITS_PER_BYTE).join(""),
        HEX_RADIX,
      ),
    );
  }
  private array(depth: number): PlistValue[] {
    const items: PlistValue[] = [];
    this.at++;
    for (this.skip(); this.peek() !== ")"; this.skip()) {
      items.push(this.value(depth + 1));
      this.skip();
      if (this.peek() === ",") this.at++;
      else if (this.peek() !== ")") this.fail(`'${this.peek()}' in array`);
    }
    this.at++;
    return items;
  }
  private dictionary(depth: number): PlistValue {
    const pairs: [string, PlistValue][] = [];
    this.at++;
    for (this.skip(); this.peek() !== "}"; this.skip()) {
      const key = this.text();
      this.expect("=");
      pairs.push([key, this.value(depth + 1)]);
      this.expect(";");
    }
    this.at++;
    return plistDictionary(pairs);
  }
  private value(depth: number): PlistValue {
    if (depth > MAX_PLIST_DEPTH) this.fail("nesting depth");
    this.skip();
    switch (this.peek()) {
      case "(":
        return this.array(depth);
      case "{":
        return this.dictionary(depth);
      case "<":
        return this.data();
      default:
        return this.text();
    }
  }
}

/** Parses the old-style (OpenStep) property list text NSString's propertyList accepts. */
export function parseOpenStepPlist(source: string): PlistValue {
  return new OpenStepReader(source).parse();
}
