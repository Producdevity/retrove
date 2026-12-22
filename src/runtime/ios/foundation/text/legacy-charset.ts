import { VARIANTS, type CharsetName, type Variant } from "./charset-variants";

const BYTE_VALUES = 256;
const ASCII_END = 0x80;
const C1_END = 0xa0;
const FIRST_LEAD = 0x81;
const FIRST_TRAIL = 0x40;
const SUPPLEMENTARY = 0x10000;
const PrivateUse = { First: 0xe000, Last: 0xf8ff } as const;
/** Results of reading the bytes of one character so far; anything else is its code point. */
export const Step = { More: -1, Invalid: -2 } as const;

/** EUC-JP's shift to the supplementary characters of JIS X 0212, which take three bytes. */
const EUC_JP_SHIFT = 0x8f;
const EUC_FIRST = 0xa1;
/** GB 18030's four-byte forms: lead 0x81, digit, 0x81..0xFE, digit, counting up. */
const GB18030 = {
  Digit: 0x30,
  Digits: 10,
  Leads: 126,
  LastLead: 0xfe,
  BmpForms: 39_420,
  Supplementary: 189_000,
} as const;

function fourBytes(index: number): Uint8Array {
  const digits = GB18030.Digits;
  const group = Math.trunc(index / digits),
    second = Math.trunc(group / GB18030.Leads);
  return Uint8Array.of(
    FIRST_LEAD + Math.trunc(second / digits),
    GB18030.Digit + (second % digits),
    FIRST_LEAD + (group % GB18030.Leads),
    GB18030.Digit + (index % digits),
  );
}
const within = (value: number, ranges: Variant["leads"]): boolean =>
  ranges.some(([first, last]) => value >= first && value <= last);

/** A legacy encoding read by the character with the browser's own tables, and also written. */
export class LegacyCharset {
  readonly longest: number;
  readonly #variant: Variant;
  readonly #decoder: TextDecoder;
  readonly #steps = new Map<number, number>();
  #places: Map<number, Uint8Array> | undefined;
  constructor(variant: Variant) {
    this.#variant = variant;
    this.longest = variant.longest;
    this.#decoder = new TextDecoder(variant.label, { fatal: true });
  }

  #incomplete(bytes: Uint8Array): boolean {
    const [lead = 0, second = 0, third] = bytes,
      { label, leads, longest } = this.#variant;
    if (bytes.length === 1) return within(lead, leads);
    if (bytes.length === longest) return false;
    if (label === "euc-jp") return lead === EUC_JP_SHIFT && second >= EUC_FIRST;
    const digit = second >= GB18030.Digit && second < GB18030.Digit + GB18030.Digits;
    if (label !== "gb18030" || !digit) return false;
    return third === undefined || (third >= FIRST_LEAD && third <= GB18030.LastLead);
  }
  /** Bytes the encoding leaves unassigned, which browsers read as control or private characters. */
  #unassigned(code: number): boolean {
    const { controls, privateUse } = this.#variant;
    if (code >= ASCII_END && code < C1_END) return !controls;
    return code >= PrivateUse.First && code <= PrivateUse.Last && !privateUse;
  }
  #read(bytes: Uint8Array): number {
    if (this.#incomplete(bytes)) return Step.More;
    if (this.#variant.euc && bytes.length > 1 && bytes.some((byte) => byte < EUC_FIRST))
      return Step.Invalid;
    try {
      const [character, extra] = this.#decoder.decode(bytes);
      const code = character?.codePointAt(0);
      return code === undefined || extra !== undefined || this.#unassigned(code)
        ? Step.Invalid
        : code;
    } catch {
      return Step.Invalid;
    }
  }
  /** Reads the character that `length` bytes at `at` make up. */
  step(bytes: Uint8Array, at: number, length: number): number {
    let key = 0;
    for (let index = at; index < at + length; index++)
      key = key * BYTE_VALUES + (bytes[index] ?? 0);
    const known = this.#variant.replace?.get(key) ?? (key < ASCII_END ? key : this.#steps.get(key));
    if (known !== undefined) return known;
    const result = this.#read(bytes.slice(at, at + length));
    this.#steps.set(key, result);
    return result;
  }
  /** The whole text, or null when some bytes are not valid. */
  decode(bytes: Uint8Array): string | null {
    const pieces: string[] = [];
    for (let at = 0; at < bytes.length;) {
      let length = 1,
        code = this.step(bytes, at, length);
      while (code === Step.More && at + length < bytes.length)
        code = this.step(bytes, at, ++length);
      if (code < 0) return null;
      pieces.push(String.fromCodePoint(code));
      at += length;
    }
    return pieces.join("");
  }
  /** The bytes of one character, or undefined when the encoding lacks it. */
  encode(code: number): Uint8Array | undefined {
    if (this.#variant.label === "gb18030" && code >= SUPPLEMENTARY)
      return fourBytes(GB18030.Supplementary + code - SUPPLEMENTARY);
    this.#places ??= this.#writable();
    return this.#places.get(code);
  }

  #writable(): Map<number, Uint8Array> {
    const places = new Map<number, Uint8Array>();
    const { label, longest, readOnly, lastPlace, aliases } = this.#variant;
    const place = (...values: number[]): void => {
      const bytes = Uint8Array.from(values),
        code = this.step(bytes, 0, bytes.length);
      if (code >= 0 && (!places.has(code) || lastPlace?.includes(String.fromCodePoint(code))))
        places.set(code, bytes);
    };
    for (let byte = 0; byte < BYTE_VALUES; byte++) place(byte);
    if (longest > 1)
      for (let lead = FIRST_LEAD; lead < BYTE_VALUES; lead++)
        if (!readOnly || !within(lead, readOnly))
          for (let trail = FIRST_TRAIL; trail < BYTE_VALUES; trail++) place(lead, trail);
    if (label === "euc-jp")
      for (let row = EUC_FIRST; row < BYTE_VALUES; row++)
        for (let cell = EUC_FIRST; cell < BYTE_VALUES; cell++) place(EUC_JP_SHIFT, row, cell);
    if (label === "gb18030")
      for (let index = 0; index < GB18030.BmpForms; index++) place(...fourBytes(index));
    for (const [, alias = "", same = ""] of (aliases ?? "").matchAll(/(.)(.)/gu)) {
      const code = alias.codePointAt(0) ?? 0,
        bytes = places.get(same.codePointAt(0) ?? 0);
      if (bytes && !places.has(code)) places.set(code, bytes);
    }
    return places;
  }
}

const charsets = new Map<CharsetName, LegacyCharset | undefined>();

/** The named charset, or undefined where the platform has no tables for it. */
export function legacyCharset(name: CharsetName): LegacyCharset | undefined {
  if (!charsets.has(name)) {
    let charset: LegacyCharset | undefined;
    try {
      charset = new LegacyCharset(VARIANTS[name]);
    } catch {
      charset = undefined;
    }
    charsets.set(name, charset);
  }
  return charsets.get(name);
}
