import { ExceptionName, GuestRaise } from "../exceptions";
import type { Detection } from "./data-detector";
/** NSRegularExpressionOptions. */
export const RegexOption = {
  CaseInsensitive: 1,
  AllowComments: 2,
  IgnoreMetacharacters: 4,
  DotMatchesNewlines: 8,
  AnchorsMatchLines: 16,
} as const;
/** Escapes and inline syntax ICU accepts and JavaScript does not. */
const ICU_ESCAPES = new Map([
  ["\\A", "(?<![\\s\\S])"],
  ["\\z", "(?![\\s\\S])"],
  ["\\Z", "(?=\\r?\\n?(?![\\s\\S]))"],
  ["\\h", "[\\t\\p{Zs}]"],
  ["\\a", "\\x07"],
  ["\\e", "\\x1b"],
]);
const INLINE_FLAGS = /^\(\?([imsx]+)\)/u;
const QUOTED = /\\Q([\s\S]*?)(?:\\E|$)/gu;
const TOKEN = /\\[\s\S]|\[\^?\]?(?:\\[\s\S]|\[:\^?\w+:\]|[^\]\\])*\]|\s+|#[^\n]*|[\s\S]/gu;
const POSSESSIVE = /(?<=(?:^|[^\\])(?:[*+?}]))\+/gu;
const POSIX_CLASSES: Readonly<Record<string, string>> = {
  alpha: "\\p{L}",
  digit: "\\p{Nd}",
  alnum: "\\p{L}\\p{Nd}",
  space: "\\s",
  upper: "\\p{Lu}",
  lower: "\\p{Ll}",
  punct: "\\p{P}",
};
const FLAG_OPTIONS = new Map<string, number>([
  ["i", RegexOption.CaseInsensitive],
  ["m", RegexOption.AnchorsMatchLines],
  ["s", RegexOption.DotMatchesNewlines],
  ["x", RegexOption.AllowComments],
]);

export const escapeRegex = (value: string): string => value.replace(/[*?+[(){}^$|\\./]/gu, "\\$&");

function translate(pattern: string, comments: boolean): string {
  const quoted = pattern.replace(QUOTED, (_, literal: string) => escapeRegex(literal));
  return (quoted.match(TOKEN) ?? [])
    .map((token) => {
      if (token.startsWith("["))
        return token.replace(
          /\[:(\w+):\]/gu,
          (whole, name: string) => POSIX_CLASSES[name] ?? whole,
        );
      if (comments && (token.startsWith("#") || !token.trim())) return "";
      return ICU_ESCAPES.get(token) ?? token;
    })
    .join("")
    .replace(POSSESSIVE, "");
}
/** Compiles an ICU pattern, or returns undefined when JavaScript cannot express it. */
export function compileRegex(pattern: string, options: number): RegExp | undefined {
  let source = pattern,
    active = options;
  if (options & RegexOption.IgnoreMetacharacters) source = escapeRegex(pattern);
  else {
    const inline = INLINE_FLAGS.exec(source);
    for (const flag of inline?.[1] ?? "") active |= FLAG_OPTIONS.get(flag) ?? 0;
    source = translate(
      source.slice(inline?.[0].length ?? 0),
      Boolean(active & RegexOption.AllowComments),
    );
  }
  const flags =
    "dg" +
    (active & RegexOption.CaseInsensitive ? "i" : "") +
    (active & RegexOption.AnchorsMatchLines ? "m" : "") +
    (active & RegexOption.DotMatchesNewlines ? "s" : "");
  // Unicode mode has ICU's character semantics but rejects some escapes ICU allows.
  for (const mode of ["u", ""])
    try {
      return new RegExp(source, flags + mode);
    } catch {
      continue;
    }
  return undefined;
}
/** A capture's UTF-16 range, or undefined for a group that did not take part. */
export type Capture = readonly [location: number, length: number] | undefined;
export interface RegexMatch {
  readonly captures: readonly Capture[];
  /** Set for NSDataDetector matches, which have no pattern. */
  readonly detection?: Detection | undefined;
}
export function matchesIn(
  regex: RegExp,
  text: string,
  location: number,
  length: number,
  anchored = false,
): RegexMatch[] {
  if (location + length > text.length)
    throw new GuestRaise(ExceptionName.Range, "NSRegularExpression range out of bounds");
  const matches: RegexMatch[] = [];
  let next = 0;
  for (const match of text.slice(location, location + length).matchAll(regex)) {
    if (anchored && match.index !== next) break;
    next = match.index + match[0].length;
    matches.push({
      captures: Array.from(match.indices ?? [], (range) =>
        range ? ([location + range[0], range[1] - range[0]] as const) : undefined,
      ),
    });
  }
  return matches;
}
const TEMPLATE = /\\([\s\S])|\$(\d+)/gu;
/** Expands "$1" and "\$" in an NSRegularExpression replacement template. */
export function expandTemplate(template: string, text: string, match: RegexMatch): string {
  return template.replace(TEMPLATE, (_, escaped?: string, group?: string) => {
    if (escaped !== undefined) return escaped;
    let digits = group ?? "";
    while (digits.length > 1 && Number(digits) >= match.captures.length)
      digits = digits.slice(0, -1);
    const capture = match.captures[Number(digits)];
    const rest = (group ?? "").slice(digits.length);
    return (capture ? text.slice(capture[0], capture[0] + capture[1]) : "") + rest;
  });
}
export function replaceMatches(
  text: string,
  matches: readonly RegexMatch[],
  template: string,
): string {
  let result = "",
    from = 0;
  for (const match of matches) {
    const [whole] = match.captures;
    if (!whole) continue;
    result += text.slice(from, whole[0]) + expandTemplate(template, text, match);
    from = whole[0] + whole[1];
  }
  return result + text.slice(from);
}
/** Escapes "$" and "\\" so the string is a literal replacement template. */
export const escapeTemplate = (value: string): string => value.replace(/[\\$]/gu, "\\$&");
/** The match with every capture moved by `offset`. */
export const shiftMatch = (match: RegexMatch, offset: number): RegexMatch => ({
  captures: match.captures.map((range) => (range ? [range[0] + offset, range[1]] : range)),
});
