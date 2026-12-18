import { CLASS_FRAGMENTS } from "./character-classes";
import { RegexCode, RegexError } from "./regex-constants";

const HEX_RADIX = 16;
const HEX_WIDTH = 2;
const BYTE_LIMIT = 256;
const MARKER = 2;
const COLLATING_NAMES: Readonly<Record<string, string>> = {
  NUL: "\0",
  tab: "\t",
  newline: "\n",
  space: " ",
  hyphen: "-",
  "hyphen-minus": "-",
  period: ".",
  "full-stop": ".",
  slash: "/",
  "left-square-bracket": "[",
  "right-square-bracket": "]",
  backslash: "\\",
  "circumflex-accent": "^",
  underscore: "_",
  comma: ",",
  colon: ":",
};

export const hex = (code: number): string =>
  `\\x${code.toString(HEX_RADIX).padStart(HEX_WIDTH, "0")}`;

const Ascii = { UpperStart: 0x41, UpperEnd: 0x5a, LowerStart: 0x61, LowerEnd: 0x7a } as const;
const CASE_OFFSET = 0x20;
const isUpper = (code: number) => code >= Ascii.UpperStart && code <= Ascii.UpperEnd;
const isLower = (code: number) => code >= Ascii.LowerStart && code <= Ascii.LowerEnd;

/** The ASCII letters of a range, shifted into the opposite case. */
function swapped(low: number, high: number): [number, number][] {
  const pairs: [number, number][] = [];
  const upper = [Math.max(low, Ascii.UpperStart), Math.min(high, Ascii.UpperEnd)] as const;
  if (upper[0] <= upper[1]) pairs.push([upper[0] + CASE_OFFSET, upper[1] + CASE_OFFSET]);
  const lower = [Math.max(low, Ascii.LowerStart), Math.min(high, Ascii.LowerEnd)] as const;
  if (lower[0] <= lower[1]) pairs.push([lower[0] - CASE_OFFSET, lower[1] - CASE_OFFSET]);
  return pairs;
}

export interface BracketOptions {
  readonly ignoreCase: boolean;
  readonly newline: boolean;
}
export interface Bracket {
  readonly source: string;
  readonly next: number;
}

/** Reads one `[.x.]`, `[=x=]` or plain character; returns its code and the position after it. */
function element(text: string, at: number): { code: number; next: number } {
  const open = text.charAt(at);
  const kind = text.charAt(at + 1);
  if (open === "[" && (kind === "." || kind === "=")) {
    const close = text.indexOf(`${kind}]`, at + MARKER);
    if (close < 0) throw new RegexError(RegexCode.Bracket);
    const name = text.slice(at + MARKER, close);
    const value = name.length === 1 ? name : COLLATING_NAMES[name];
    if (value === undefined) throw new RegexError(RegexCode.Collate);
    return { code: value.charCodeAt(0), next: close + MARKER };
  }
  const code = text.charCodeAt(at);
  if (code >= BYTE_LIMIT) throw new RegexError(RegexCode.IllegalSequence);
  return { code, next: at + 1 };
}

/** Translates a POSIX bracket expression whose `[` sits just before `start`. */
export function parseBracket(text: string, start: number, options: BracketOptions): Bracket {
  let at = start;
  const negate = text.charAt(at) === "^";
  if (negate) at++;
  const parts: string[] = [];
  const add = (low: number, high: number) => {
    parts.push(low === high ? hex(low) : `${hex(low)}-${hex(high)}`);
    if (options.ignoreCase)
      for (const [from, to] of swapped(low, high)) parts.push(`${hex(from)}-${hex(to)}`);
  };
  for (let first = true; ; first = false) {
    if (at >= text.length) throw new RegexError(RegexCode.Bracket);
    if (text.charAt(at) === "]" && !first) {
      at++;
      break;
    }
    if (text.startsWith("[:", at)) {
      const close = text.indexOf(":]", at + MARKER);
      if (close < 0) throw new RegexError(RegexCode.Bracket);
      let name = text.slice(at + MARKER, close);
      if (options.ignoreCase && (name === "upper" || name === "lower")) name = "alpha";
      const fragment = CLASS_FRAGMENTS[name];
      if (fragment === undefined) throw new RegexError(RegexCode.CharacterType);
      parts.push(fragment);
      at = close + MARKER;
      continue;
    }
    const low = element(text, at);
    at = low.next;
    if (text.charAt(at) === "-" && text.charAt(at + 1) !== "]" && at + 1 < text.length) {
      const high = element(text, at + 1);
      if (low.code > high.code) throw new RegexError(RegexCode.Range);
      add(low.code, high.code);
      at = high.next;
    } else add(low.code, low.code);
  }
  const extra = negate && options.newline ? "\\n" : "";
  return { source: `[${negate ? "^" : ""}${parts.join("")}${extra}]`, next: at };
}

export const isLetter = (code: number): boolean => isUpper(code) || isLower(code);
export const otherCase = (code: number): number =>
  isUpper(code) ? code + CASE_OFFSET : code - CASE_OFFSET;
