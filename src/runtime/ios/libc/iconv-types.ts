/** One step of decoding: a code point (undefined for bytes that produce none, like a BOM), or why it failed. */
export type Decoded =
  | { readonly kind: "char"; readonly code: number | undefined; readonly length: number }
  | { readonly kind: "incomplete" }
  | { readonly kind: "invalid" };

export interface Decoder {
  decode(bytes: Uint8Array, at: number): Decoded;
  reset(): void;
}
export interface Encoder {
  /** Bytes for one code point, or undefined when the target cannot represent it. */
  encode(code: number, started: boolean): Uint8Array | undefined;
}

export const INCOMPLETE: Decoded = { kind: "incomplete" };
export const INVALID: Decoded = { kind: "invalid" };
export const char = (code: number | undefined, length: number): Decoded => ({
  kind: "char",
  code,
  length,
});

export const Unicode = {
  Max: 0x10ffff,
  HighSurrogateStart: 0xd800,
  LowSurrogateStart: 0xdc00,
  LowSurrogateEnd: 0xdfff,
  SupplementaryStart: 0x10000,
  Bom: 0xfeff,
  ByteOrderSwapped: 0xfffe,
  Replacement: 0x3f,
} as const;
export const isSurrogate = (code: number): boolean =>
  code >= Unicode.HighSurrogateStart && code <= Unicode.LowSurrogateEnd;
