import {
  INCOMPLETE,
  INVALID,
  Unicode,
  char,
  isSurrogate,
  type Decoded,
  type Decoder,
  type Encoder,
} from "./iconv-types";

const Utf8 = {
  Continuation: 0x80,
  ContinuationMask: 0xc0,
  PayloadMask: 0x3f,
  TwoByte: 0xc0,
  ThreeByte: 0xe0,
  FourByte: 0xf0,
  Ascii: 0x80,
  SmallestTwo: 0xc2,
  LargestTwo: 0xdf,
  LargestFour: 0xf4,
  ShiftBits: 6,
} as const;
const Utf16 = { SurrogateBits: 10, HighStart: 0xd800, HighEnd: 0xdbff, LowStart: 0xdc00 } as const;
const WORD_BYTES = 4;
const UNIT_BYTES = 2;
const BYTE_MASK = 0xff;
const LEAD_PAYLOAD: Readonly<Record<number, number>> = { 2: 0x1f, 3: 0x0f, 4: 0x07 };
const SMALLEST: Readonly<Record<number, number>> = { 1: 0, 2: 0x80, 3: 0x800, 4: 0x10000 };

function utf8Length(first: number): number {
  if (first < Utf8.Ascii) return 1;
  if (first >= Utf8.SmallestTwo && first <= Utf8.LargestTwo) return UNIT_BYTES;
  if (first >= Utf8.ThreeByte && first < Utf8.FourByte) return WORD_BYTES - 1;
  if (first >= Utf8.FourByte && first <= Utf8.LargestFour) return WORD_BYTES;
  return 0;
}

export class Utf8Decoder implements Decoder {
  reset(): void {}

  decode(bytes: Uint8Array, at: number): Decoded {
    const first = bytes[at] ?? 0;
    const length = utf8Length(first);
    if (!length) return INVALID;
    const available = Math.min(length, bytes.length - at);
    let code = length === 1 ? first : first & (LEAD_PAYLOAD[length] ?? 0);
    for (let index = 1; index < available; index++) {
      const next = bytes[at + index] ?? 0;
      if ((next & Utf8.ContinuationMask) !== Utf8.Continuation) return INVALID;
      code = (code << Utf8.ShiftBits) | (next & Utf8.PayloadMask);
    }
    if (available < length) return INCOMPLETE;
    const smallest = SMALLEST[length] ?? 0;
    if (code < smallest || isSurrogate(code) || code > Unicode.Max) return INVALID;
    return char(code, length);
  }
}

export const utf8Encoder: Encoder = {
  encode(code) {
    if (isSurrogate(code) || code > Unicode.Max) return undefined;
    if (code < Utf8.Ascii) return Uint8Array.of(code);
    return new TextEncoder().encode(String.fromCodePoint(code));
  },
};

export type ByteOrder = "little" | "big";
export interface UnitOptions {
  /** Width of one code unit in bytes: 2 for UTF-16 and UCS-2, 4 for UTF-32 and UCS-4. */
  readonly width: number;
  readonly surrogates: boolean;
  /** The order is fixed, or sniffed from a BOM with `fallback` when there is none. */
  readonly order: ByteOrder | undefined;
  readonly fallback: ByteOrder;
  readonly bom: boolean;
}

function readUnit(bytes: Uint8Array, at: number, width: number, order: ByteOrder): number {
  let value = 0;
  for (let index = 0; index < width; index++) {
    const byte = bytes[at + (order === "little" ? width - 1 - index : index)] ?? 0;
    value = value * (BYTE_MASK + 1) + byte;
  }
  return value;
}

function writeUnit(value: number, width: number, order: ByteOrder): number[] {
  const bytes: number[] = [];
  for (let index = 0; index < width; index++)
    bytes.push(Math.floor(value / (BYTE_MASK + 1) ** index) & BYTE_MASK);
  return order === "little" ? bytes : bytes.reverse();
}

export class UnitDecoder implements Decoder {
  #order: ByteOrder | undefined;

  constructor(readonly options: UnitOptions) {
    this.#order = options.order;
  }

  reset(): void {
    this.#order = this.options.order;
  }

  decode(bytes: Uint8Array, at: number): Decoded {
    const { width, surrogates } = this.options;
    if (bytes.length - at < width) return INCOMPLETE;
    if (!this.#order) {
      const little = readUnit(bytes, at, width, "little");
      const big = readUnit(bytes, at, width, "big");
      if (big === Unicode.Bom) this.#order = "big";
      else if (little === Unicode.Bom) this.#order = "little";
      if (this.#order) return char(undefined, width);
      this.#order = this.options.fallback;
    }
    const unit = readUnit(bytes, at, width, this.#order);
    if (width === WORD_BYTES)
      return unit > Unicode.Max || isSurrogate(unit) ? INVALID : char(unit, width);
    if (!isSurrogate(unit)) return char(unit, width);
    if (!surrogates || unit >= Utf16.LowStart) return INVALID;
    if (bytes.length - at < width + width) return INCOMPLETE;
    const low = readUnit(bytes, at + width, width, this.#order);
    if (low < Utf16.LowStart || low > Unicode.LowSurrogateEnd) return INVALID;
    const high = unit - Utf16.HighStart,
      lower = low - Utf16.LowStart;
    return char(Unicode.SupplementaryStart + (high << Utf16.SurrogateBits) + lower, width + width);
  }
}

export function unitEncoder(options: UnitOptions): Encoder {
  const order = options.order ?? "little";
  const { width } = options;
  return {
    encode(code, started) {
      if (isSurrogate(code) || code > Unicode.Max) return undefined;
      const units: number[] = [];
      if (options.bom && !started) units.push(Unicode.Bom);
      if (width === WORD_BYTES || code < Unicode.SupplementaryStart) units.push(code);
      else if (!options.surrogates) return undefined;
      else {
        const offset = code - Unicode.SupplementaryStart;
        units.push(Utf16.HighStart + (offset >> Utf16.SurrogateBits));
        units.push(Utf16.LowStart + (offset & ((1 << Utf16.SurrogateBits) - 1)));
      }
      return Uint8Array.from(units.flatMap((unit) => writeUnit(unit, width, order)));
    },
  };
}
