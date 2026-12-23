const HEX = 16;

export type RtfToken =
  | { readonly kind: "open" | "close" }
  | { readonly kind: "text"; readonly text: string }
  /** A character of the current font's code page. */
  | { readonly kind: "byte"; readonly byte: number }
  | { readonly kind: "word"; readonly word: string; readonly value: number | undefined };

const TOKEN =
  /([{}])|\\([a-z]+)(-?\d+)? ?|\\'([0-9a-f]{2})|\\([^a-z])|([\r\n]+)|([^\\{}\r\n\u0080-\u00ff]+)|([\u0080-\u00ff])/giu;

/** The groups, control words and characters of an RTF file read as single bytes. */
export function* rtfTokens(source: string): Generator<RtfToken> {
  for (const match of source.matchAll(TOKEN)) {
    const [, brace, word, value, hex, symbol, , text, high] = match;
    if (brace) yield { kind: brace === "{" ? "open" : "close" };
    else if (word) yield { kind: "word", word, value: value ? Number(value) : undefined };
    else if (hex) yield { kind: "byte", byte: parseInt(hex, HEX) };
    else if (symbol) yield { kind: "word", word: symbol, value: undefined };
    else if (text) yield { kind: "text", text };
    else if (high) yield { kind: "byte", byte: high.charCodeAt(0) };
  }
}

export const LATIN_CODE_PAGE = 1252;
const MAC_CODE_PAGE = 10_000;
const THAI_CODE_PAGE = 874;
/** The Windows code page of a font's \fcharset. */
const CHARSETS = new Map(
  "77:10000 128:932 129:949 134:936 136:950 161:1253 162:1254 163:1258 177:1255 178:1256 186:1257 204:1251 222:874 238:1250"
    .split(" ")
    .map((pair) => {
      const [charset, page] = pair.split(":").map(Number);
      return [charset ?? 0, page ?? LATIN_CODE_PAGE] as const;
    }),
);
export const codePageOf = (charset: number): number | undefined => CHARSETS.get(charset);
const LABELS = new Map([
  [MAC_CODE_PAGE, "macintosh"],
  [THAI_CODE_PAGE, "windows-874"],
  ...["932 shift_jis", "936 gbk", "949 euc-kr", "950 big5", "65001 utf-8"].map((pair) => {
    const [page, label = ""] = pair.split(" ");
    return [Number(page), label] as const;
  }),
]);
/** The text of bytes in a Windows code page. */
export function decodePage(bytes: readonly number[], page = LATIN_CODE_PAGE): string {
  const label = LABELS.get(page) ?? `windows-${page}`;
  try {
    return new TextDecoder(label).decode(Uint8Array.from(bytes));
  } catch {
    return new TextDecoder(`windows-${LATIN_CODE_PAGE}`).decode(Uint8Array.from(bytes));
  }
}
