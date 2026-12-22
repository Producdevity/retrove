import { readCStringBytes } from "../../../memory/guest-memory";
import { decodeText } from "../text/encoding";
import { charsetFor } from "../text/legacy-encodings";
import { CFEncoding, nsEncodingFor } from "../string-encodings";
import {
  Argument,
  classPointer,
  type CoreFoundationFunction,
  type CoreFoundationHost,
} from "./types";

const MUTABLE_STRING = "NSMutableString";
const UTF8_UNIT_BYTES = 3;
const UTF16_UNIT_BYTES = 2;
const UTF32_UNIT_BYTES = 4;
const UTF16_ENCODINGS: readonly number[] = [
  CFEncoding.Unicode,
  CFEncoding.UTF16BE,
  CFEncoding.UTF16LE,
];
const UTF32_ENCODINGS: readonly number[] = [
  CFEncoding.UTF32,
  CFEncoding.UTF32BE,
  CFEncoding.UTF32LE,
];
function maximumUnitBytes(encoding: number): number {
  if (encoding === CFEncoding.UTF8) return UTF8_UNIT_BYTES;
  if (UTF16_ENCODINGS.includes(encoding)) return UTF16_UNIT_BYTES;
  if (UTF32_ENCODINGS.includes(encoding)) return UTF32_UNIT_BYTES;
  return charsetFor(encoding)?.longest ?? 1;
}
const SURROUNDING_WHITESPACE = /^[\s\0]+|[\s\0]+$/gu;
/** CFStringCompareFlags. */
const CompareFlag = { CaseInsensitive: 1, Localized: 32, Numerically: 64 } as const;

function byOrder(left: string | number, right: string | number): number {
  return left === right ? 0 : left < right ? -1 : 1;
}
export function compareStrings(left: string, right: string, flags: number): number {
  const fold = flags & CompareFlag.CaseInsensitive;
  if (flags & (CompareFlag.Numerically | CompareFlag.Localized))
    return Math.sign(
      new Intl.Collator("en", {
        numeric: Boolean(flags & CompareFlag.Numerically),
        sensitivity: fold ? "accent" : "variant",
      }).compare(left, right),
    );
  return fold ? byOrder(left.toLowerCase(), right.toLowerCase()) : byOrder(left, right);
}

/** CFString creation, copying, measuring and editing; mutable strings are NSMutableString. */
export function mutableStringFunctions(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const { text, makeString } = host;
  const mutable = (value: string) =>
    makeString(value, host.alloc(classPointer(host, MUTABLE_STRING)));
  const test =
    (matches: (value: string, part: string) => boolean): CoreFoundationFunction =>
    (a) =>
      Number(matches(text(a(Argument.First)), text(a(Argument.Second))));
  return {
    _CFStringCreateMutable: () => mutable(""),
    _CFStringCreateMutableCopy: (a) => (a(Argument.Third) ? mutable(text(a(Argument.Third))) : 0),
    _CFStringCreateCopy: (a) => (a(Argument.Second) ? makeString(text(a(Argument.Second))) : 0),
    _CFStringCreateWithCString: (a) => {
      if (!a(Argument.Second)) return 0;
      const value = decodeText(
        readCStringBytes(host.cpu, a(Argument.Second)),
        nsEncodingFor(a(Argument.Third)),
      );
      return value === null ? 0 : makeString(value);
    },
    _CFStringCreateWithSubstring: (a) => {
      const value = text(a(Argument.Second)),
        start = a(Argument.Third),
        end = start + a(Argument.Fourth);
      if (end > value.length) throw new Error("CFRange outside string");
      return makeString(value.slice(start, end));
    },
    _CFStringGetLength: (a) => text(a(Argument.First)).length,
    _CFStringGetMaximumSizeForEncoding: (a) =>
      a(Argument.First) * maximumUnitBytes(a(Argument.Second)),
    _CFStringCompare: (a) =>
      compareStrings(text(a(Argument.First)), text(a(Argument.Second)), a(Argument.Third)),
    _CFStringHasPrefix: test((value, part) => value.startsWith(part)),
    _CFStringHasSuffix: test((value, part) => value.endsWith(part)),
    _CFStringAppend: (a) => {
      makeString(text(a(Argument.First)) + text(a(Argument.Second)), a(Argument.First));
    },
    _CFStringTrimWhitespace: (a) => {
      makeString(text(a(Argument.First)).replace(SURROUNDING_WHITESPACE, ""), a(Argument.First));
    },
  };
}
