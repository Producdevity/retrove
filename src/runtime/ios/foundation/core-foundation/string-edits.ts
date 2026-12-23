import { after } from "../../libc/files/eventually";
import { readCStringBytes } from "../../../memory/guest-memory";
import { decodeText } from "../text/encoding";
import { nsEncodingFor } from "../string-encodings";
import { findAll } from "./string-search";
import { textRange } from "./string-queries";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

/** By CFStringNormalizationForm. */
const NORMALIZATION_FORMS = ["NFD", "NFKD", "NFC", "NFKC"] as const;
type Arguments = (index: number) => number;

/** `value` cut to `length`, or filled up to it from the filler's character at `from`. */
function padded(value: string, filler: string, length: number, from: number): string {
  if (length <= value.length || !filler) return value.slice(0, length);
  let extra = "";
  for (let i = 0; value.length + extra.length < length; i++)
    extra += filler.charAt((from + i) % filler.length);
  return value + extra;
}
/** The mutable-string operations that rewrite a string from its text. */
export function stringEdits(host: CoreFoundationHost): Record<string, CoreFoundationFunction> {
  const { text, makeString } = host;
  const set = (target: number, value: string): void => {
    makeString(value, target);
  };
  const splice = (a: Arguments, replacement: string): void => {
    const value = text(a(0)),
      { start, end } = textRange(a, 1, value.length);
    set(a(0), value.slice(0, start) + replacement + value.slice(end));
  };
  const convert =
    (selector: string): CoreFoundationFunction =>
    async (a) => {
      const result = await host.send(a(0), selector);
      if (typeof result === "number") set(a(0), text(result));
    };
  const trim: CoreFoundationFunction = (a) => {
    const part = text(a(1));
    let value = text(a(0));
    if (part) {
      while (value.startsWith(part)) value = value.slice(part.length);
      while (value.endsWith(part)) value = value.slice(0, -part.length);
    }
    set(a(0), value);
  };
  const replaceFound: CoreFoundationFunction = (a) => {
    const value = text(a(0)),
      { start, end } = textRange(a, Argument.Fourth, value.length);
    const hits = findAll(value, text(a(1)), start, end, a(Argument.Sixth));
    let result = "",
      from = 0;
    for (const [at, length] of hits) {
      result += value.slice(from, at) + text(a(Argument.Third));
      from = at + length;
    }
    set(a(0), result + value.slice(from));
    return hits.length;
  };
  return {
    _CFStringReplace: (a) => splice(a, text(a(Argument.Fourth))),
    _CFStringReplaceAll: (a) => set(a(0), text(a(1))),
    _CFStringInsert: (a) => {
      const value = text(a(0));
      if (a(1) > value.length) throw new Error("CFString index outside string");
      set(a(0), value.slice(0, a(1)) + text(a(Argument.Third)) + value.slice(a(1)));
    },
    _CFStringDelete: (a) => splice(a, ""),
    _CFStringPad: (a) =>
      set(a(0), padded(text(a(0)), a(1) ? text(a(1)) : "", a(Argument.Third), a(Argument.Fourth))),
    _CFStringTrim: trim,
    _CFStringFindAndReplace: replaceFound,
    _CFStringLowercase: convert("lowercaseString"),
    _CFStringUppercase: convert("uppercaseString"),
    _CFStringCapitalize: convert("capitalizedString"),
    _CFStringNormalize: (a) => {
      const form = NORMALIZATION_FORMS[a(1)];
      if (form) set(a(0), text(a(0)).normalize(form));
    },
    _CFStringAppendCString: (a) => {
      const value = decodeText(readCStringBytes(host.cpu, a(1)), nsEncodingFor(a(Argument.Third)));
      if (value !== null) set(a(0), text(a(0)) + value);
    },
    _CFStringAppendFormatAndArguments: (a) =>
      after(
        host.foundation.formatted(a(Argument.Third), (index) =>
          host.read(a(Argument.Fourth) + index * Uint32Array.BYTES_PER_ELEMENT),
        ),
        (value) => set(a(0), text(a(0)) + value),
      ),
  };
}
