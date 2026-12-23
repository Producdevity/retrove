import { HEX_RADIX } from "../host/constants";

const INDENT = "    ";
const NESTED_GAP = "    ";
const PLAIN_STRING = /^[A-Za-z0-9_$+/:.-]+$/u;
const ASCII_PRINTABLE_END = 0x7e;
const ASCII_PRINTABLE_START = 0x20;
const ESCAPE_DIGITS = 4;
/** Values that print without quotes; the text of any other object is quoted like a string. */
const UNQUOTED = ["NSNumber", "NSData"];

export interface Describer {
  isKind: (pointer: number, className: string) => boolean;
  items: (pointer: number) => readonly number[];
  entries: (pointer: number) => readonly [number, number][];
  text: (pointer: number) => string;
  leaf: (pointer: number) => string;
}

/** The old-style property list text NSLog prints for a string inside a collection. */
export function quotedText(value: string, always = false): string {
  if (!always && PLAIN_STRING.test(value)) return value;
  let escaped = "";
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (character === '"' || character === "\\") escaped += "\\" + character;
    else if (character === "\n") escaped += "\\n";
    else if (code < ASCII_PRINTABLE_START && character !== "\t") escaped += "\\U" + hex(code);
    else if (code > ASCII_PRINTABLE_END)
      for (let unit = 0; unit < character.length; unit++)
        escaped += "\\U" + hex(character.charCodeAt(unit));
    else escaped += character;
  }
  return `"${escaped}"`;
}
function hex(code: number): string {
  return code.toString(HEX_RADIX).padStart(ESCAPE_DIGITS, "0");
}
function sortedEntries(d: Describer, pointer: number): [number, number][] {
  const entries = [...d.entries(pointer)];
  if (entries.every(([key]) => d.isKind(key, "NSString")))
    entries.sort(([left], [right]) => {
      const a = d.text(left),
        b = d.text(right);
      return a < b ? -1 : a > b ? 1 : 0;
    });
  return entries;
}
function element(d: Describer, pointer: number, level: number): string {
  if (d.isKind(pointer, "NSString")) return quotedText(d.text(pointer));
  const nested = describeCollection(d, pointer, level);
  if (nested !== undefined) return nested;
  const text = d.leaf(pointer);
  return UNQUOTED.some((name) => d.isKind(pointer, name)) ? text : quotedText(text);
}
/** NSArray, NSDictionary and NSSet descriptions as Foundation prints them; undefined for other objects. */
export function describeCollection(d: Describer, pointer: number, level = 0): string | undefined {
  const pad = INDENT.repeat(level + 1),
    close = INDENT.repeat(level);
  const lines = (parts: readonly string[], open: string, end: string, terminator: string) => {
    if (!parts.length) return `${open}\n${close}${end}`;
    const body = parts.map((part) => pad + part).join(terminator === ";" ? ";\n" : ",\n");
    return `${open}\n${body}${terminator === ";" ? ";" : ""}\n${close}${end}`;
  };
  if (d.isKind(pointer, "NSDictionary"))
    return lines(
      sortedEntries(d, pointer).map(([key, value]) => {
        const nested = describeCollection(d, value, level + 1);
        return `${element(d, key, level + 1)} = ${nested === undefined ? element(d, value, level + 1) : NESTED_GAP + nested}`;
      }),
      "{",
      "}",
      ";",
    );
  const unordered = d.isKind(pointer, "NSSet") || d.isKind(pointer, "NSOrderedSet");
  const members = unordered || d.isKind(pointer, "NSArray");
  if (!members) return undefined;
  const text = lines(
    d.items(pointer).map((member) => element(d, member, level + 1)),
    "(",
    ")",
    ",",
  );
  return unordered ? `{${text}}` : text;
}
