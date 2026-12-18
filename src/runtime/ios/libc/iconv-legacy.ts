import { INVALID, Unicode, char, type Decoded, type Decoder, type Encoder } from "./iconv-types";

const HIGH_START = 0x80;
const BYTE_COUNT = 0x100;
const ASCII_END = 0x7f;
const LATIN1_END = 0xff;
/** Windows-1252 leaves these five bytes unassigned; the WHATWG table maps them to controls. */
const UNASSIGNED_1252: Readonly<Record<number, true>> = {
  0x81: true,
  0x8d: true,
  0x8f: true,
  0x90: true,
  0x9d: true,
};

export type Charset = "ascii" | "latin1" | "windows-1252" | "macintosh";

/** The characters of bytes 0x80..0xFF, from the platform's own decoder; undefined when unavailable. */
function highHalf(label: string): string[] | undefined {
  try {
    const decoder = new TextDecoder(label);
    return Array.from({ length: BYTE_COUNT - HIGH_START }, (_, index) =>
      decoder.decode(Uint8Array.of(HIGH_START + index)),
    );
  } catch {
    return undefined;
  }
}

export function charsetAvailable(charset: Charset): boolean {
  return charset !== "windows-1252" && charset !== "macintosh" ? true : !!highHalf(charset);
}

export class ByteDecoder implements Decoder {
  readonly #table: string[] | undefined;

  constructor(readonly charset: Charset) {
    this.#table =
      charset === "windows-1252" || charset === "macintosh" ? highHalf(charset) : undefined;
  }

  reset(): void {}

  decode(bytes: Uint8Array, at: number): Decoded {
    const byte = bytes[at] ?? 0;
    if (byte <= ASCII_END) return char(byte, 1);
    if (this.charset === "ascii") return INVALID;
    if (this.charset === "latin1") return char(byte, 1);
    if (this.charset === "windows-1252" && byte in UNASSIGNED_1252) return INVALID;
    const text = this.#table?.[byte - HIGH_START];
    return text === undefined ? INVALID : char(text.codePointAt(0), 1);
  }
}

export function byteEncoder(charset: Charset): Encoder {
  const reverse = new Map<number, number>();
  if (charset === "windows-1252" || charset === "macintosh")
    highHalf(charset)?.forEach((text, index) => {
      const byte = HIGH_START + index;
      const code = text.codePointAt(0);
      if (code !== undefined && !(charset === "windows-1252" && byte in UNASSIGNED_1252))
        reverse.set(code, byte);
    });
  return {
    encode(code) {
      if (code <= ASCII_END) return Uint8Array.of(code);
      if (charset === "ascii" || code > Unicode.Max) return undefined;
      if (charset === "latin1") return code <= LATIN1_END ? Uint8Array.of(code) : undefined;
      const byte = reverse.get(code);
      return byte === undefined ? undefined : Uint8Array.of(byte);
    },
  };
}
