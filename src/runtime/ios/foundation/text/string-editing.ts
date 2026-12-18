import { ExceptionName, GuestRaise } from "../exceptions";
import { Argument, type FoundationHost } from "../../objc/host";
import type { CharacterSet } from "../character-set";
import type { CharacterSets } from "../character-set-host";
import { addPercentEncoding } from "./percent-escapes";

const STRING = "NSString";
const NORMALIZATIONS = [
  ["precomposedStringWithCanonicalMapping", "NFC"],
  ["decomposedStringWithCanonicalMapping", "NFD"],
  ["precomposedStringWithCompatibilityMapping", "NFKC"],
  ["decomposedStringWithCompatibilityMapping", "NFKD"],
] as const;

interface EditingHost extends Pick<FoundationHost, "method" | "text" | "string"> {
  /** An autoreleased NSArray. */
  array(values: number[]): number;
}

export function trimmed(value: string, set: CharacterSet): string {
  const characters = Array.from(value);
  const first = characters.findIndex((character) => !set.contains(character));
  if (first < 0) return "";
  const last = characters.findLastIndex((character) => !set.contains(character));
  return characters.slice(first, last + 1).join("");
}
export function separated(value: string, set: CharacterSet): string[] {
  const parts = [""];
  for (const character of value)
    if (set.contains(character)) parts.push("");
    else parts.push((parts.pop() ?? "") + character);
  return parts;
}
/** Shortens the text or extends it with the repeated pad, entered at `start`. */
export function padded(value: string, length: number, pad: string, start: number): string {
  if (length <= value.length) return value.slice(0, length);
  if (start >= pad.length)
    throw new GuestRaise(ExceptionName.Range, "NSString padding index outside the pad string");
  const missing = length - value.length;
  return (
    value + pad.repeat(Math.ceil((start + missing) / pad.length)).slice(start, start + missing)
  );
}
/** Resolves "~", repeated slashes, "." and, for absolute paths, "..". */
export function standardizedPath(path: string): string {
  const expanded = path.replace(/^~(?=\/|$)/u, "");
  const absolute = expanded.startsWith("/") || path.startsWith("~");
  const parts: string[] = [];
  for (const part of expanded.split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." && absolute) parts.pop();
    else parts.push(part);
  }
  return (absolute ? "/" : "") + parts.join("/");
}

export function installStringEditing(host: EditingHost, sets: CharacterSets): void {
  const { method, text, string } = host;
  method(STRING, false, "stringByTrimmingCharactersInSet:", (self, args) =>
    string(trimmed(text(self), sets.get(args(Argument.First)))),
  );
  method(STRING, false, "componentsSeparatedByCharactersInSet:", (self, args) =>
    host.array(separated(text(self), sets.get(args(Argument.First))).map(string)),
  );
  method(STRING, false, "stringByPaddingToLength:withString:startingAtIndex:", (self, args) =>
    string(
      padded(text(self), args(Argument.First), text(args(Argument.Second)), args(Argument.Third)),
    ),
  );
  for (const [selector, form] of NORMALIZATIONS)
    method(STRING, false, selector, (self) => string(text(self).normalize(form)));
  method(STRING, false, "stringByAddingPercentEncodingWithAllowedCharacters:", (self, args) =>
    string(addPercentEncoding(text(self), sets.get(args(Argument.First)))),
  );
  method(STRING, false, "stringByStandardizingPath", (self) =>
    string(standardizedPath(text(self))),
  );
}
