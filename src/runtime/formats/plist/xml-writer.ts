import { ArchiveReference } from "../../ios/foundation/archives/graph";
import { dictionaryValue } from "../../ios/foundation/property-lists";
import { MAX_PLIST_DEPTH } from "./values";

const HEADER =
  '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n';
const FOOTER = "</plist>\n";
const DATA_LINE_BYTES = 51;
const MILLISECONDS_PER_SECOND = 1000;
const FRACTION = /\.\d{3}Z$/;
/** How XML property lists spell an NSKeyedArchiver UID. */
const UID_KEY = "CF$UID";
const TAB = 0x09;
const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const SPACE = 0x20;
const ESCAPES = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
]);

function escaped(text: string): string {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < SPACE && code !== TAB && code !== LINE_FEED && code !== CARRIAGE_RETURN)
      throw Error("Invalid character in XML plist string");
  }
  return text.replace(/[&<>]/g, (char) => ESCAPES.get(char) ?? char);
}
function base64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function dataLines(bytes: Uint8Array, indent: string): string {
  const lines: string[] = [];
  for (let at = 0; at < bytes.length; at += DATA_LINE_BYTES)
    lines.push(`${indent}${base64(bytes.subarray(at, at + DATA_LINE_BYTES))}`);
  return lines.join("\n");
}
function real(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "+infinity" : "-infinity";
  return String(value);
}
function scalar(value: unknown, indent: string): string | undefined {
  if (typeof value === "string") return `${indent}<string>${escaped(value)}</string>`;
  if (typeof value === "boolean") return `${indent}<${value}/>`;
  if (typeof value === "bigint") return `${indent}<integer>${value}</integer>`;
  if (typeof value === "number")
    return Number.isSafeInteger(value)
      ? `${indent}<integer>${value}</integer>`
      : `${indent}<real>${real(value)}</real>`;
  if (value instanceof Date) {
    const stamp = new Date(
      Math.floor(value.getTime() / MILLISECONDS_PER_SECOND) * MILLISECONDS_PER_SECOND,
    );
    return `${indent}<date>${stamp.toISOString().replace(FRACTION, "Z")}</date>`;
  }
  if (value instanceof ArchiveReference)
    return `${indent}<dict>\n${indent}\t<key>${UID_KEY}</key>\n${indent}\t<integer>${value.index}</integer>\n${indent}</dict>`;
  if (value instanceof Uint8Array)
    return value.length
      ? `${indent}<data>\n${dataLines(value, indent)}\n${indent}</data>`
      : `${indent}<data></data>`;
  return undefined;
}
function container(value: unknown, indent: string, depth: number, active: Set<object>): string {
  if (!value || typeof value !== "object" || depth > MAX_PLIST_DEPTH || active.has(value))
    throw Error("Invalid XML plist value");
  if (!Array.isArray(value) && !dictionaryValue(value)) throw Error("Invalid XML plist value");
  active.add(value);
  const inner = `${indent}\t`;
  const lines: string[] = [];
  const kind = Array.isArray(value) ? "array" : "dict";
  if (Array.isArray(value))
    for (const item of value) lines.push(encode(item, inner, depth + 1, active));
  else
    for (const [key, item] of Object.entries(value).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    )) {
      lines.push(`${inner}<key>${escaped(key)}</key>`, encode(item, inner, depth + 1, active));
    }
  active.delete(value);
  return lines.length
    ? `${indent}<${kind}>\n${lines.join("\n")}\n${indent}</${kind}>`
    : `${indent}<${kind}/>`;
}
function encode(value: unknown, indent: string, depth: number, active: Set<object>): string {
  return scalar(value, indent) ?? container(value, indent, depth, active);
}

/** An Apple XML property list, with dictionary keys in sorted order. */
export function encodeXmlPlist(value: unknown): Uint8Array {
  return new TextEncoder().encode(`${HEADER}${encode(value, "", 0, new Set())}\n${FOOTER}`);
}
