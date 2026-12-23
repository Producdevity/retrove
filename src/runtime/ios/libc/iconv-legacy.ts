import type { CharsetName } from "../foundation/text/charset-variants";
import { legacyCharset, Step, type LegacyCharset } from "../foundation/text/legacy-charset";
import { INCOMPLETE, INVALID, char, type Decoded, type Decoder, type Encoder } from "./iconv-types";

const ASCII_END = 0x7f;
const LATIN1_END = 0xff;

export type Charset = "ascii" | "latin1" | CharsetName;
/** The first `limit` + 1 code points as bytes, or one of the platform's own encodings. */
type Table = { readonly limit: number } | LegacyCharset;

function tableOf(charset: Charset): Table | undefined {
  if (charset === "ascii") return { limit: ASCII_END };
  return charset === "latin1" ? { limit: LATIN1_END } : legacyCharset(charset);
}
export function charsetAvailable(charset: Charset): boolean {
  return tableOf(charset) !== undefined;
}

export class ByteDecoder implements Decoder {
  readonly #table: Table | undefined;

  constructor(charset: Charset) {
    this.#table = tableOf(charset);
  }

  reset(): void {}

  decode(bytes: Uint8Array, at: number): Decoded {
    const table = this.#table,
      byte = bytes[at] ?? 0;
    if (!table) return INVALID;
    if ("limit" in table) return byte <= table.limit ? char(byte, 1) : INVALID;
    for (let length = 1; at + length <= bytes.length; length++) {
      const code = table.step(bytes, at, length);
      if (code !== Step.More) return code < 0 ? INVALID : char(code, length);
    }
    return INCOMPLETE;
  }
}

export function byteEncoder(charset: Charset): Encoder {
  const table = tableOf(charset);
  return {
    encode(code) {
      if (!table) return undefined;
      if ("limit" in table) return code <= table.limit ? Uint8Array.of(code) : undefined;
      return table.encode(code);
    },
  };
}
