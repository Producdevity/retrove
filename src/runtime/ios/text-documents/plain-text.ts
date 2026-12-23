import { decodeText, StringEncoding } from "../foundation/text/encoding";
import { DocumentType } from "./constants";
import { decodePage, LATIN_CODE_PAGE } from "./rtf-tokens";
import { isRtf } from "./rtf-reader";

export interface DecodedText {
  readonly text: string;
  readonly encoding: number;
}
const WINDOWS_LATIN = 12;
/** Byte order marks, the longest first. */
const MARKS = [
  { mark: "\u00ef\u00bb\u00bf", encoding: StringEncoding.UTF8 },
  { mark: "\u00ff\u00fe", encoding: StringEncoding.UTF16LE },
  { mark: "\u00fe\u00ff", encoding: StringEncoding.UTF16BE },
] as const;
const CHARSET = /<meta[^>]*charset\s*=\s*["']?\s*([\w-]+)/iu;
const HEAD_BYTES = 1024;

/** The bytes as one character each. */
export const byteText = (bytes: Uint8Array): string =>
  decodeText(bytes, StringEncoding.Latin1) ?? "";
function marked(bytes: Uint8Array): DecodedText | undefined {
  const start = byteText(bytes.subarray(0, 1 + 1 + 1)),
    found = MARKS.find(({ mark }) => start.startsWith(mark));
  const text = found && decodeText(bytes.subarray(found.mark.length), found.encoding);
  return found && typeof text === "string" ? { text, encoding: found.encoding } : undefined;
}
/** Text in the encoding asked for, or in the one its bytes speak for; undefined if it is not. */
export function decodePlain(bytes: Uint8Array, encoding: number): DecodedText | undefined {
  if (encoding) {
    const text = marked(bytes)?.text ?? decodeText(bytes, encoding);
    return text === null ? undefined : { text, encoding };
  }
  const known = marked(bytes);
  if (known) return known;
  const text = decodeText(bytes, StringEncoding.UTF8);
  if (text !== null) return { text, encoding: StringEncoding.UTF8 };
  return { text: decodePage([...bytes]), encoding: WINDOWS_LATIN };
}
/** HTML names its own encoding; without a name it is Windows Latin, as in WebKit. */
export function decodeHtml(bytes: Uint8Array, encoding: number): DecodedText | undefined {
  if (encoding) return decodePlain(bytes, encoding);
  const known = marked(bytes);
  if (known) return known;
  const [, charset] = CHARSET.exec(byteText(bytes.subarray(0, HEAD_BYTES))) ?? [];
  if (/^utf-?8$/iu.test(charset ?? "")) {
    const text = new TextDecoder().decode(bytes);
    return { text, encoding: StringEncoding.UTF8 };
  }
  const page = /^(?:windows-|cp)(\d+)$/iu.exec(charset ?? "")?.[1];
  return {
    text: decodePage([...bytes], page ? Number(page) : LATIN_CODE_PAGE),
    encoding: WINDOWS_LATIN,
  };
}
const EXTENSIONS: Readonly<Record<string, string>> = {
  ...{ rtf: DocumentType.Rtf, html: DocumentType.Html, htm: DocumentType.Html },
};
/** The type of a document that nobody gave one, from its first bytes or its file name. */
export function guessType(bytes: Uint8Array, name: string): string {
  const start = byteText(bytes.subarray(0, HEAD_BYTES));
  if (isRtf(start)) return DocumentType.Rtf;
  if (/^\s*(?:<!doctype\s+html|<html)/iu.test(start)) return DocumentType.Html;
  return EXTENSIONS[name.split(".").at(-1)?.toLowerCase() ?? ""] ?? DocumentType.Plain;
}
