import {
  URL_HOST_EXTRA,
  URL_PATH_EXTRA,
  URL_QUERY_EXTRA,
  URL_USER_EXTRA,
} from "../character-set-host";
import { CharacterSet } from "../character-set";
import { StringEncoding } from "../text/encoding";
import { addPercentEncoding, replacePercentEscapes } from "../text/percent-escapes";

export const MAX_PORT = 65535;
/** The percent-encoded text of each part of a URL; undefined where the URL has no such part. */
export interface UrlParts {
  scheme: string | undefined;
  user: string | undefined;
  password: string | undefined;
  host: string | undefined;
  port: number | undefined;
  path: string;
  query: string | undefined;
  fragment: string | undefined;
}
export type EncodedPart = "user" | "password" | "host" | "path" | "query" | "fragment";
const ALLOWED: Record<EncodedPart, CharacterSet> = {
  user: CharacterSet.urlComponent(URL_USER_EXTRA),
  password: CharacterSet.urlComponent(URL_USER_EXTRA),
  host: CharacterSet.urlComponent(URL_HOST_EXTRA),
  path: CharacterSet.urlComponent(URL_PATH_EXTRA),
  query: CharacterSet.urlComponent(URL_QUERY_EXTRA),
  fragment: CharacterSet.urlComponent(URL_QUERY_EXTRA),
};
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*$/u;
const ESCAPE = /^%[0-9A-Fa-f]{2}/u;
const PORT = /^[0-9]+$/u;
const URL_SYNTAX = /^(?:([^:/?#]+):)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/su;
export const emptyParts = (): UrlParts => ({
  scheme: undefined,
  user: undefined,
  password: undefined,
  host: undefined,
  port: undefined,
  path: "",
  query: undefined,
  fragment: undefined,
});
export const isScheme = (value: string): boolean => SCHEME.test(value);
export function encodePart(part: EncodedPart, value: string): string {
  return addPercentEncoding(value, ALLOWED[part]);
}
export function decodePart(value: string): string {
  return replacePercentEscapes(value, StringEncoding.UTF8) ?? value;
}
/** Whether text only holds characters the part may contain, with escapes as %XX. */
export function isValidEncoded(part: EncodedPart, value: string): boolean {
  for (let index = 0; index < value.length;) {
    const character = String.fromCodePoint(value.codePointAt(index) ?? 0);
    if (character === "%") {
      if (!ESCAPE.test(value.slice(index))) return false;
      index += ESCAPE_LENGTH;
      continue;
    }
    if (!ALLOWED[part].contains(character)) return false;
    index += character.length;
  }
  return true;
}
const ESCAPE_LENGTH = 3;
function splitAuthority(authority: string, parts: UrlParts): boolean {
  const at = authority.lastIndexOf("@");
  const userinfo = at < 0 ? undefined : authority.slice(0, at);
  let hostPort = at < 0 ? authority : authority.slice(at + 1);
  if (userinfo !== undefined) {
    const colon = userinfo.indexOf(":");
    parts.user = colon < 0 ? userinfo : userinfo.slice(0, colon);
    if (colon >= 0) parts.password = userinfo.slice(colon + 1);
  }
  const closing = hostPort.startsWith("[") ? hostPort.indexOf("]") : -1;
  const colon = hostPort.lastIndexOf(":");
  if (colon > closing) {
    const port = hostPort.slice(colon + 1);
    hostPort = hostPort.slice(0, colon);
    if (port) {
      if (!PORT.test(port) || Number(port) > MAX_PORT) return false;
      parts.port = Number(port);
    }
  }
  parts.host = hostPort;
  return true;
}
/** RFC 3986 parsing; undefined for text that is not a valid URL string. */
export function parseUrl(text: string): UrlParts | undefined {
  const match = URL_SYNTAX.exec(text);
  if (!match) return undefined;
  const [, scheme, authority, path = "", query, fragment] = match;
  if (scheme !== undefined && !SCHEME.test(scheme)) return undefined;
  const parts: UrlParts = { ...emptyParts(), scheme, path, query, fragment };
  if (authority !== undefined && !splitAuthority(authority, parts)) return undefined;
  const checks: [EncodedPart, string | undefined][] = [
    ["user", parts.user],
    ["password", parts.password],
    ["host", parts.host],
    ["path", parts.path],
    ["query", parts.query],
    ["fragment", parts.fragment],
  ];
  for (const [part, value] of checks)
    if (value !== undefined && !isValidEncoded(part, value)) return undefined;
  return parts;
}
/** The URL text, or undefined when the parts cannot form one. */
export function serializeUrl(parts: UrlParts): string | undefined {
  const hasAuthority =
    parts.host !== undefined ||
    parts.user !== undefined ||
    parts.password !== undefined ||
    parts.port !== undefined;
  if (hasAuthority && parts.path && !parts.path.startsWith("/")) return undefined;
  if (!hasAuthority && parts.path.startsWith("//")) return undefined;
  let text = parts.scheme === undefined ? "" : `${parts.scheme}:`;
  if (hasAuthority) {
    text += "//";
    if (parts.user !== undefined || parts.password !== undefined)
      text += `${parts.user ?? ""}${parts.password === undefined ? "" : `:${parts.password}`}@`;
    text += parts.host ?? "";
    if (parts.port !== undefined) text += `:${parts.port}`;
  }
  text += parts.path;
  if (parts.query !== undefined) text += `?${parts.query}`;
  if (parts.fragment !== undefined) text += `#${parts.fragment}`;
  return text;
}
