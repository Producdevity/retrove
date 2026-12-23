import { WORD_BYTES } from "../../abi/scalars";
import { allocatorDenied } from "./allocator";
import { CollectionClass } from "./collection-factory";
import type { Collections } from "./collections";
import { findText, SearchFlag } from "./string-search";
import { textRange } from "./string-queries";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

type Functions = Record<string, CoreFoundationFunction>;
const { First, Second, Third, Fourth, Fifth, Sixth } = Argument;
const NOT_FOUND = 0xffff_ffff;
const RANGE_BYTES = WORD_BYTES + WORD_BYTES;
const MUTABLE_STRING = "NSMutableString";

/** Every occurrence in the order the options search in, none sharing characters with another. */
function occurrences(
  value: string,
  wanted: string,
  range: { readonly start: number; readonly end: number },
  options: number,
): [number, number][] {
  const found: [number, number][] = [];
  let { start, end } = range;
  for (;;) {
    const hit = findText(value, wanted, start, end, options);
    if (!hit) return found;
    found.push(hit);
    if (options & SearchFlag.Backwards) end = hit[0];
    else start = hit[0] + hit[1];
  }
}

/** The characters of a range with their places, a surrogate pair being one character. */
function characters(value: string, start: number, end: number): { at: number; text: string }[] {
  const result: { at: number; text: string }[] = [];
  let at = start;
  for (const text of value.slice(start, end)) {
    result.push({ at, text });
    at += text.length;
  }
  return result;
}

/** CFString searches that report several places or look for a kind of character, and folding. */
export function stringFindFunctions(host: CoreFoundationHost, collections: Collections): Functions {
  let release = 0;
  /** An array of CFRange pointers that frees the ranges it holds. */
  const rangeArray = (ranges: readonly [number, number][]): number => {
    release ||= host.hostGate({ name: "CFRange release" }, (a) => host.heap.free(a(Second)));
    const array = collections.register(CollectionClass.Array, {
      kind: "array",
      keys: [0, release, 0, 0],
      values: [],
    });
    for (const [location, length] of ranges) {
      const at = host.heap.alloc(RANGE_BYTES);
      host.write(at, location);
      host.write(at + WORD_BYTES, length);
      collections.listState(array)?.list.push(at);
    }
    return array;
  };
  return {
    _CFStringCreateArrayWithFindResults: (a) => {
      if (allocatorDenied(host, a(First))) return 0;
      const value = host.text(a(Second));
      const range = textRange(a, Fourth, value.length);
      const found = occurrences(value, host.text(a(Third)), range, a(Sixth));
      return found.length ? rangeArray(found) : 0;
    },
    _CFStringFindCharacterFromSet: async (a) => {
      const value = host.text(a(First)),
        { start, end } = textRange(a, Third, value.length),
        options = a(Fifth);
      let candidates = characters(value, start, end);
      if (options & SearchFlag.Backwards) candidates.reverse();
      if (options & SearchFlag.Anchored) candidates = candidates.slice(0, 1);
      for (const { at, text } of candidates) {
        const point = text.codePointAt(0) ?? 0;
        if (!(await host.send(a(Second), "longCharacterIsMember:", [point]))) continue;
        if (a(Sixth)) {
          host.write(a(Sixth), at);
          host.write(a(Sixth) + WORD_BYTES, text.length);
        }
        return 1;
      }
      return 0;
    },
    _CFStringFold: async (a) => {
      if (!host.isKind(a(First), MUTABLE_STRING)) return;
      const folded = await host.send(a(First), "stringByFoldingWithOptions:locale:", [
        a(Second),
        a(Third),
      ]);
      if (typeof folded === "number") host.makeString(host.text(folded), a(First));
    },
    // iOS has hyphenation patterns for some languages; here there are none for any.
    _CFStringIsHyphenationAvailableForLocale: () => 0,
    _CFStringGetHyphenationLocationBeforeIndex: () => NOT_FOUND,
  };
}
