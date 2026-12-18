import { ByteDecoder, byteEncoder, charsetAvailable, type Charset } from "./iconv-legacy";
import type { Decoder, Encoder } from "./iconv-types";
import {
  UnitDecoder,
  Utf8Decoder,
  unitEncoder,
  utf8Encoder,
  type UnitOptions,
} from "./iconv-unicode";

const NARROW = 2;
const WIDE = 4;
const unit = (width: number, surrogates: boolean, order: UnitOptions["order"], bom: boolean) =>
  ({ width, surrogates, order, fallback: "big", bom }) satisfies UnitOptions;

type Family =
  | { readonly kind: "utf8" }
  | { readonly kind: "unit"; readonly options: UnitOptions }
  | { readonly kind: "byte"; readonly charset: Charset };

const FAMILIES = new Map<string, Family>();
const alias = (family: Family, ...names: string[]) =>
  names.forEach((name) => FAMILIES.set(name, family));
alias({ kind: "utf8" }, "UTF-8", "UTF8");
alias(
  { kind: "byte", charset: "ascii" },
  "ASCII",
  "US-ASCII",
  "ANSI_X3.4-1968",
  "ISO646-US",
  "646",
  "CP367",
  "IBM367",
  "US",
);
alias(
  { kind: "byte", charset: "latin1" },
  "ISO-8859-1",
  "ISO8859-1",
  "ISO_8859-1",
  "ISO88591",
  "LATIN1",
  "L1",
  "CP819",
  "IBM819",
);
alias({ kind: "byte", charset: "windows-1252" }, "WINDOWS-1252", "CP1252", "MS-ANSI");
alias({ kind: "byte", charset: "macintosh" }, "MACROMAN", "MACINTOSH", "MAC", "CSMACINTOSH");
alias({ kind: "unit", options: unit(NARROW, true, undefined, true) }, "UTF-16", "UTF16");
alias({ kind: "unit", options: unit(NARROW, true, "little", false) }, "UTF-16LE", "UTF16LE");
alias({ kind: "unit", options: unit(NARROW, true, "big", false) }, "UTF-16BE", "UTF16BE");
alias(
  { kind: "unit", options: unit(NARROW, false, undefined, false) },
  "UCS-2",
  "UCS2",
  "ISO-10646-UCS-2",
);
alias({ kind: "unit", options: unit(NARROW, false, "little", false) }, "UCS-2LE", "UCS-2-INTERNAL");
alias({ kind: "unit", options: unit(NARROW, false, "big", false) }, "UCS-2BE");
alias({ kind: "unit", options: unit(WIDE, false, undefined, true) }, "UTF-32", "UTF32");
alias(
  { kind: "unit", options: unit(WIDE, false, "little", false) },
  "UTF-32LE",
  "UCS-4LE",
  "WCHAR_T",
);
alias({ kind: "unit", options: unit(WIDE, false, "big", false) }, "UTF-32BE", "UCS-4BE");
alias(
  { kind: "unit", options: unit(WIDE, false, undefined, false) },
  "UCS-4",
  "UCS4",
  "ISO-10646-UCS-4",
);

export interface Charsets {
  readonly decoder: Decoder;
  readonly encoder: Encoder;
  readonly ignore: boolean;
  readonly transliterate: boolean;
}

function lookup(name: string): Family | undefined {
  const family = FAMILIES.get(name);
  if (family?.kind === "byte" && !charsetAvailable(family.charset)) return undefined;
  return family;
}

const decoderOf = (family: Family): Decoder =>
  family.kind === "utf8"
    ? new Utf8Decoder()
    : family.kind === "unit"
      ? new UnitDecoder(family.options)
      : new ByteDecoder(family.charset);
const encoderOf = (family: Family): Encoder =>
  family.kind === "utf8"
    ? utf8Encoder
    : family.kind === "unit"
      ? unitEncoder(family.options)
      : byteEncoder(family.charset);

/** Opens a conversion; the target may carry //IGNORE and //TRANSLIT. Undefined when a name is unknown. */
export function openCharsets(to: string, from: string): Charsets | undefined {
  const [target = "", ...suffixes] = to.toUpperCase().split("//");
  const source = lookup(from.toUpperCase().split("//")[0] ?? "");
  const destination = lookup(target);
  if (!source || !destination) return undefined;
  return {
    decoder: decoderOf(source),
    encoder: encoderOf(destination),
    ignore: suffixes.includes("IGNORE"),
    transliterate: suffixes.includes("TRANSLIT"),
  };
}
