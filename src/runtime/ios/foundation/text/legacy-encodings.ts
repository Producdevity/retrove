import type { CharsetName } from "./charset-variants";
import { legacyCharset, type LegacyCharset } from "./legacy-charset";

export interface LegacyEncoding {
  readonly cf: number;
  /** The NSStringEncoding, where it is not the CF value with its high bit set. */
  readonly ns?: number;
  readonly iana: string;
  readonly charset: CharsetName;
}
/** CFStringEncodingExt.h's encodings that browsers can read, with the charset of each. */
export const LEGACY_ENCODINGS: readonly LegacyEncoding[] = [
  { cf: 0x0000, ns: 30, iana: "macintosh", charset: "macintosh" },
  { cf: 0x0007, iana: "x-mac-cyrillic", charset: "x-mac-cyrillic" },
  { cf: 0x0202, ns: 9, iana: "iso-8859-2", charset: "iso-8859-2" },
  { cf: 0x0203, iana: "iso-8859-3", charset: "iso-8859-3" },
  { cf: 0x0204, iana: "iso-8859-4", charset: "iso-8859-4" },
  { cf: 0x0205, iana: "iso-8859-5", charset: "iso-8859-5" },
  { cf: 0x0206, iana: "iso-8859-6", charset: "iso-8859-6" },
  { cf: 0x0207, iana: "iso-8859-7", charset: "iso-8859-7" },
  { cf: 0x0208, iana: "iso-8859-8", charset: "iso-8859-8" },
  { cf: 0x0209, iana: "iso-8859-9", charset: "iso-8859-9" },
  { cf: 0x020a, iana: "iso-8859-10", charset: "iso-8859-10" },
  { cf: 0x020d, iana: "iso-8859-13", charset: "iso-8859-13" },
  { cf: 0x020e, iana: "iso-8859-14", charset: "iso-8859-14" },
  { cf: 0x020f, iana: "iso-8859-15", charset: "iso-8859-15" },
  { cf: 0x041b, iana: "cp866", charset: "ibm866" },
  { cf: 0x041d, iana: "cp874", charset: "windows-874" },
  { cf: 0x0420, ns: 8, iana: "cp932", charset: "cp932" },
  { cf: 0x0421, iana: "cp936", charset: "gbk" },
  { cf: 0x0422, iana: "cp949", charset: "cp949" },
  { cf: 0x0423, iana: "cp950", charset: "big5" },
  { cf: 0x0500, ns: 12, iana: "windows-1252", charset: "windows-1252" },
  { cf: 0x0501, ns: 15, iana: "windows-1250", charset: "windows-1250" },
  { cf: 0x0502, ns: 11, iana: "windows-1251", charset: "windows-1251" },
  { cf: 0x0503, ns: 13, iana: "windows-1253", charset: "windows-1253" },
  { cf: 0x0504, ns: 14, iana: "windows-1254", charset: "windows-1254" },
  { cf: 0x0505, iana: "windows-1255", charset: "windows-1255" },
  { cf: 0x0506, iana: "windows-1256", charset: "windows-1256" },
  { cf: 0x0507, iana: "windows-1257", charset: "windows-1257" },
  { cf: 0x0508, iana: "windows-1258", charset: "windows-1258" },
  { cf: 0x0631, iana: "gbk", charset: "gbk" },
  { cf: 0x0632, iana: "gb18030", charset: "gb18030" },
  { cf: 0x0920, ns: 3, iana: "euc-jp", charset: "euc-jp" },
  { cf: 0x0930, iana: "gb2312", charset: "gb2312" },
  { cf: 0x0940, iana: "euc-kr", charset: "euc-kr" },
  { cf: 0x0a01, iana: "shift_jis", charset: "cp932" },
  { cf: 0x0a02, iana: "koi8-r", charset: "koi8-r" },
  { cf: 0x0a03, iana: "big5", charset: "big5" },
  { cf: 0x0a08, iana: "koi8-u", charset: "koi8-u" },
];
const BY_CF = new Map(LEGACY_ENCODINGS.map((encoding) => [encoding.cf, encoding]));

/** The charset behind a CFStringEncoding, when it is one of the table's. */
export function charsetFor(cf: number): LegacyCharset | undefined {
  const found = BY_CF.get(cf);
  return found && legacyCharset(found.charset);
}

/** The bytes of `value`, or null when the encoding is unknown or lacks one of its characters. */
export function encodeLegacy(value: string, cf: number): Uint8Array | null {
  const charset = charsetFor(cf);
  if (!charset) return null;
  const bytes: number[] = [];
  for (const character of value) {
    const encoded = charset.encode(character.codePointAt(0) ?? 0);
    if (!encoded) return null;
    bytes.push(...encoded);
  }
  return Uint8Array.from(bytes);
}
