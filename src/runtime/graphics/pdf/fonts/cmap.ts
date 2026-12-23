import type { PdfDocument } from "../file/document";
import { Fields, numberValue, type PdfObject } from "../file/objects";
import { PdfParser } from "../file/parser";

const BYTE_BITS = 8;
const MAX_WIDTH = 4;
const MAX_RANGE = 0x1_0000;
const MAX_NESTING = 4;
const PAIR = 2;
const TRIPLE = 3;
/** A run of codes with the same length. */
interface CodeRange {
  readonly length: number;
  readonly low: number;
  readonly high: number;
}
const codeOf = (bytes: Uint8Array) =>
  bytes.reduce((value, byte) => value * (1 << BYTE_BITS) + byte, 0);
const textOf = (bytes: Uint8Array) => new TextDecoder("utf-16be").decode(bytes);

/** A character map: codes to character identifiers, or to text for /ToUnicode. */
export class CharacterMap {
  private readonly ranges: CodeRange[] = [];
  private readonly runs: (CodeRange & { readonly first: number })[] = [];
  private readonly singles = new Map<number, number>();
  private readonly texts = new Map<number, string>();
  vertical = false;
  private base: CharacterMap | undefined;
  /** Codes stand for themselves. */
  private identity = false;

  static identity(vertical: boolean): CharacterMap {
    const map = new CharacterMap();
    map.identity = true;
    map.vertical = vertical;
    map.ranges.push({ length: PAIR, low: 0, high: MAX_RANGE - 1 });
    return map;
  }
  static read(document: PdfDocument, object: PdfObject, depth = 0): CharacterMap | undefined {
    if (object.kind === "name")
      return CharacterMap.identity(object.value.endsWith("V") && object.value !== "V");
    if (object.kind !== "stream" || depth > MAX_NESTING) return undefined;
    const data = document.data(object);
    if (data?.format !== "raw") return undefined;
    const map = new CharacterMap(),
      fields = new Fields(document, object.dictionary);
    map.vertical = fields.number("WMode") === 1;
    const base = fields.get("UseCMap");
    if (base.kind !== "null") map.base = CharacterMap.read(document, base, depth + 1);
    map.parse(data.bytes);
    return map;
  }

  private parse(bytes: Uint8Array): void {
    const parser = new PdfParser(bytes, 0, false);
    let operands: PdfObject[] = [];
    for (let token = parser.next(); token; token = parser.next()) {
      if (token.kind !== "operator") {
        operands.push(token);
        continue;
      }
      if (token.value === "endcodespacerange") this.codeSpace(operands);
      else if (token.value === "endcidchar" || token.value === "endbfchar") this.single(operands);
      else if (token.value === "endcidrange" || token.value === "endbfrange") this.range(operands);
      else if (token.value === "def") {
        const [key, value] = operands.slice(-PAIR);
        if (key?.kind === "name" && key.value === "WMode") this.vertical = numberValue(value) === 1;
      }
      operands = [];
    }
  }
  private codeSpace(operands: readonly PdfObject[]): void {
    for (let at = 0; at + 1 < operands.length; at += PAIR) {
      const [low, high] = operands.slice(at, at + PAIR);
      if (low?.kind === "string" && high?.kind === "string")
        this.ranges.push({
          length: low.bytes.length,
          low: codeOf(low.bytes),
          high: codeOf(high.bytes),
        });
    }
  }
  private single(operands: readonly PdfObject[]): void {
    for (let at = 0; at + 1 < operands.length; at += PAIR) {
      const [code, value] = operands.slice(at, at + PAIR);
      if (code?.kind !== "string" || !value) continue;
      if (value.kind === "string") this.texts.set(codeOf(code.bytes), textOf(value.bytes));
      else this.singles.set(codeOf(code.bytes), numberValue(value) ?? 0);
    }
  }
  private range(operands: readonly PdfObject[]): void {
    for (let at = 0; at + PAIR < operands.length; at += TRIPLE) {
      const [first, last, value] = operands.slice(at, at + TRIPLE);
      if (first?.kind !== "string" || last?.kind !== "string" || !value) continue;
      const low = codeOf(first.bytes),
        high = Math.min(codeOf(last.bytes), low + MAX_RANGE);
      if (value.kind === "array")
        value.items.forEach((item, index) => {
          if (item.kind === "string") this.texts.set(low + index, textOf(item.bytes));
        });
      else if (value.kind === "string") {
        const text = textOf(value.bytes),
          end = text.length - 1,
          unit = text.charCodeAt(end);
        for (let code = low; code <= high && text; code++)
          this.texts.set(code, text.slice(0, end) + String.fromCharCode(unit + code - low));
      } else
        this.runs.push({ length: first.bytes.length, low, high, first: numberValue(value) ?? 0 });
    }
  }

  /** Splits a string into codes by the code space; two bytes each when it has none. */
  *codes(bytes: Uint8Array): Generator<{ readonly code: number; readonly length: number }> {
    const ranges = this.ranges.length ? this.ranges : (this.base?.ranges ?? []);
    for (let at = 0; at < bytes.length;) {
      let length = 1,
        code = bytes[at] ?? 0;
      const fits = () =>
        ranges.some((range) => range.length === length && code >= range.low && code <= range.high);
      while (length < MAX_WIDTH && !fits() && at + length < bytes.length)
        code = code * (1 << BYTE_BITS) + (bytes[at + length++] ?? 0);
      if (!fits()) {
        length = Math.min(PAIR, bytes.length - at);
        code = codeOf(bytes.subarray(at, at + length));
      }
      yield { code, length };
      at += length;
    }
  }
  identifier(code: number): number {
    if (this.identity) return code;
    const single = this.singles.get(code);
    if (single !== undefined) return single;
    const run = this.runs.find(({ low, high }) => code >= low && code <= high);
    return run ? run.first + code - run.low : (this.base?.identifier(code) ?? 0);
  }
  text(code: number): string | undefined {
    return this.texts.get(code) ?? this.base?.text(code);
  }
}
