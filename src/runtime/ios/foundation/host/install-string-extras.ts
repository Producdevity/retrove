import { after } from "../../libc/files/eventually";
import { Argument } from "../../objc/host";
import { BYTES_PER_WORD } from "./constants";
import { StringEncoding } from "../text/encoding";
import { standardizedPath } from "../text/string-editing";
import type { FoundationContext } from "./types";

const STRING = "NSString";
const HOME = "/";
const ENCODINGS = [
  StringEncoding.ASCII,
  StringEncoding.UTF8,
  StringEncoding.Latin1,
  StringEncoding.UTF16,
  StringEncoding.UTF16BE,
  StringEncoding.UTF16LE,
  StringEncoding.MacRoman,
] as const;
const ENCODING_NAMES = new Map<number, string>([
  [StringEncoding.ASCII, "Western (ASCII)"],
  [StringEncoding.UTF8, "Unicode (UTF-8)"],
  [StringEncoding.Latin1, "Western (ISO Latin 1)"],
  [StringEncoding.UTF16, "Unicode (UTF-16)"],
  [StringEncoding.UTF16BE, "Unicode (UTF-16BE)"],
  [StringEncoding.UTF16LE, "Unicode (UTF-16LE)"],
  [StringEncoding.MacRoman, "Western (Mac OS Roman)"],
]);
const LOCALE_SKIP = 2;
const FOLD_CASE = 1;
const FOLD_DIACRITIC = 128;
const FOLD_WIDTH = 256;
/** The ideographic space and the halfwidth and fullwidth forms. */
const WIDTH_FORMS = /[\u3000\uff01-\uffee]+/gu;
const COMBINING_MARKS = /\p{M}/gu;

function folded(value: string, options: number): string {
  let result = value;
  if (options & FOLD_DIACRITIC) result = result.normalize("NFD").replace(COMBINING_MARKS, "");
  if (options & FOLD_CASE) result = result.toLowerCase();
  if (options & FOLD_WIDTH) result = result.replace(WIDTH_FORMS, (part) => part.normalize("NFKC"));
  return result;
}

export function installStringExtras(ctx: FoundationContext): void {
  const { method, h, text, string } = ctx;
  method(STRING, true, "localizedStringWithFormat:", (_, args) =>
    after(
      h.formatted(args(0), (index) => args(index + 1)),
      string,
    ),
  );
  method(STRING, false, "initWithFormat:locale:", (self, args) =>
    after(
      h.formatted(args(0), (index) => args(index + LOCALE_SKIP)),
      (value) => ctx.send(self, "initWithString:", [string(value)]),
    ),
  );
  method(STRING, false, "initWithFormat:locale:arguments:", (self, args) =>
    after(
      h.formatted(args(0), (index) => ctx.read(args(Argument.Third) + index * BYTES_PER_WORD)),
      (value) => ctx.send(self, "initWithString:", [string(value)]),
    ),
  );
  method(STRING, false, "stringByExpandingTildeInPath", (self) => {
    const value = text(self);
    return string(/^~(?=\/|$)/u.test(value) ? HOME + value.slice(1).replace(/^\//u, "") : value);
  });
  method(STRING, false, "stringByAbbreviatingWithTildeInPath", (self) => string(text(self)));
  method(STRING, false, "stringByResolvingSymlinksInPath", (self) => {
    const value = text(self);
    return string(value.startsWith("/") ? standardizedPath(value) : value);
  });
  method(STRING, false, "stringsByAppendingPaths:", (self, args) =>
    ctx.array(
      ctx.items(args(0)).map((part) => {
        const [base, tail] = [text(self).replace(/\/+$/u, ""), text(part).replace(/^\/+/u, "")];
        return string(base ? `${base}/${tail}` : tail);
      }),
    ),
  );
  method(STRING, true, "availableStringEncodings", () => {
    const list = ctx.heap.alloc((ENCODINGS.length + 1) * Uint32Array.BYTES_PER_ELEMENT);
    ENCODINGS.forEach((encoding, index) =>
      ctx.write(list + index * Uint32Array.BYTES_PER_ELEMENT, encoding),
    );
    ctx.write(list + ENCODINGS.length * Uint32Array.BYTES_PER_ELEMENT, 0);
    return list;
  });
  method(STRING, true, "localizedNameOfStringEncoding:", (_, args) =>
    string(ENCODING_NAMES.get(args(0)) ?? ""),
  );
  method(STRING, false, "stringByFoldingWithOptions:locale:", (self, args) =>
    string(folded(text(self), args(0))),
  );
}
