import { readCStringBytes, type GuestMemory } from "../../memory/guest-memory";
import { Argument } from "../objc/host";
import { byteString } from "./byte-string";
import { inClass } from "./character-classes";
import type { GuestImport } from "./guest-imports";

export const Fnmatch = {
  NoEscape: 1,
  Pathname: 2,
  Period: 4,
  LeadingDirectory: 8,
  CaseFold: 16,
} as const;
const NO_MATCH = 1;
const MATCH = 0;
const RANGE_SPAN = 2;
const SLASH = "/";
const PERIOD = ".";
const CLASS_OPEN = "[:";
const CLASS_CLOSE = ":]";

type RangeResult = { matched: boolean; next: number } | undefined;

const fold = (character: string, flags: number): string =>
  flags & Fnmatch.CaseFold ? character.toLowerCase() : character;

/** Matches one character against the bracket expression starting after '['; undefined when it is unterminated. */
function rangeMatch(pattern: string, start: number, test: string, flags: number): RangeResult {
  let at = start,
    negate = false,
    matched = false;
  if (pattern[at] === "!" || pattern[at] === "^") {
    negate = true;
    at++;
  }
  const subject = fold(test, flags);
  for (let first = true; ; first = false) {
    let low = pattern[at++];
    if (low === undefined) return undefined;
    if (low === "]" && !first) return { matched: matched !== negate, next: at };
    if (low === "[" && pattern.startsWith(CLASS_OPEN, at - 1)) {
      const close = pattern.indexOf(CLASS_CLOSE, at + 1);
      const member = close < 0 ? undefined : inClass(pattern.slice(at + 1, close), test);
      if (member !== undefined) {
        matched ||= member;
        at = close + CLASS_CLOSE.length;
        continue;
      }
    }
    if (low === "\\" && !(flags & Fnmatch.NoEscape)) low = pattern[at++];
    if (low === undefined) return undefined;
    let high = low;
    if (pattern[at] === "-" && pattern[at + 1] !== undefined && pattern[at + 1] !== "]") {
      high = pattern[at + 1] ?? low;
      at += RANGE_SPAN;
      if (high === "\\" && !(flags & Fnmatch.NoEscape)) high = pattern[at++] ?? high;
    }
    const lowest = fold(low, flags),
      highest = fold(high, flags);
    if (lowest <= subject && subject <= highest) matched = true;
  }
}

const leadingPeriod = (text: string, at: number, start: number, flags: number): boolean =>
  text[at] === PERIOD &&
  !!(flags & Fnmatch.Period) &&
  (at === start || (!!(flags & Fnmatch.Pathname) && text[at - 1] === SLASH));

function match(
  pattern: string,
  from: number,
  text: string,
  position: number,
  start: number,
  flags: number,
): number {
  let p = from,
    s = position;
  const pathname = !!(flags & Fnmatch.Pathname);
  for (;;) {
    let c = pattern[p++];
    switch (c) {
      case undefined:
        if (flags & Fnmatch.LeadingDirectory && text[s] === SLASH) return MATCH;
        return s === text.length ? MATCH : NO_MATCH;
      case "?":
        if (s >= text.length || (pathname && text[s] === SLASH)) return NO_MATCH;
        if (leadingPeriod(text, s, start, flags)) return NO_MATCH;
        s++;
        continue;
      case "*": {
        while (pattern[p] === "*") p++;
        if (leadingPeriod(text, s, start, flags)) return NO_MATCH;
        const next = pattern[p];
        if (next === undefined) {
          const clean = !pathname || !text.includes(SLASH, s);
          return clean || flags & Fnmatch.LeadingDirectory ? MATCH : NO_MATCH;
        }
        if (next === SLASH && pathname) {
          const slash = text.indexOf(SLASH, s);
          if (slash < 0) return NO_MATCH;
          s = slash;
          continue;
        }
        for (; s < text.length; s++) {
          if (match(pattern, p, text, s, start, flags) === MATCH) return MATCH;
          if (text[s] === SLASH && pathname) break;
        }
        return NO_MATCH;
      }
      case "[": {
        const test = text[s];
        if (test === undefined || (pathname && test === SLASH)) return NO_MATCH;
        const range = rangeMatch(pattern, p, test, flags);
        if (range) {
          if (!range.matched || leadingPeriod(text, s, start, flags)) return NO_MATCH;
          p = range.next;
          s++;
          continue;
        }
        break;
      }
      case "\\":
        if (!(flags & Fnmatch.NoEscape)) c = pattern[p] === undefined ? "\\" : pattern[p++];
        break;
      default:
    }
    const test = text[s];
    if (test === undefined || fold(c ?? "", flags) !== fold(test, flags)) return NO_MATCH;
    s++;
  }
}

/** fnmatch(3): 0 on a match, FNM_NOMATCH (1) otherwise; strings are byte strings. */
export function fnmatchText(pattern: string, text: string, flags: number): number {
  return match(pattern, 0, text, 0, 0, flags);
}

export function fnmatchImports(cpu: GuestMemory): Record<string, GuestImport> {
  return {
    _fnmatch: (a) =>
      fnmatchText(
        byteString(readCStringBytes(cpu, a(0))),
        byteString(readCStringBytes(cpu, a(1))),
        a(Argument.Third),
      ),
  };
}
