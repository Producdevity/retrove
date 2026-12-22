import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import { cookieFromProperties, propertiesOf } from "./cookie-properties";

const COOKIE = "NSHTTPCookie";
const SECOND_MS = 1000;
const SEPARATOR = "; ";
const DECIMAL = 10;
/** The comma between two folded Set-Cookie headers, not the one inside an Expires date. */
const FOLDED_HEADERS = /,(?=\s*[^;,=\s]+=)/u;
export const CookieProperty = {
  Name: "Name",
  Value: "Value",
  Domain: "Domain",
  Path: "Path",
  Expires: "Expires",
  Secure: "Secure",
  OriginURL: "OriginURL",
  MaximumAge: "Max-Age",
  Comment: "Comment",
  CommentURL: "CommentURL",
  Discard: "Discard",
  Port: "Port",
  Version: "Version",
} as const;

export interface Cookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
  /** Unix seconds; undefined for a session cookie. */
  readonly expires: number | undefined;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  /** Zero for a Netscape cookie, one for an RFC 2965 cookie. */
  readonly version: number;
  readonly discard: boolean;
  readonly comment: string | undefined;
  readonly commentURL: string | undefined;
  readonly ports: readonly number[];
}
const now = (): number => Date.now() / SECOND_MS;
/** The ports of a Port attribute such as "80,8080". */
export const portList = (text: string | undefined): number[] =>
  (text ?? "")
    .replaceAll('"', "")
    .split(",")
    .map((port) => Number.parseInt(port, DECIMAL))
    .filter((port) => port > 0);

export function parseCookies(header: string, url: URL, now: number): Cookie[] {
  const cookies: Cookie[] = [];
  for (const source of header.split(FOLDED_HEADERS)) {
    const [pair = "", ...attributes] = source.split(";").map((part) => part.trim());
    const at = pair.indexOf("=");
    if (at <= 0) continue;
    const values = new Map(
      attributes.map((attribute) => {
        const [key = "", ...rest] = attribute.split("=");
        return [key.trim().toLowerCase(), rest.join("=").trim()];
      }),
    );
    const domain = values.get("domain"),
      age = values.get("max-age"),
      date = Date.parse(values.get("expires") ?? "") / SECOND_MS;
    cookies.push({
      name: pair.slice(0, at).trim(),
      value: pair.slice(at + 1).trim(),
      domain: domain ? `.${domain.replace(/^\./u, "")}` : url.hostname,
      path: values.get("path") || "/",
      expires: age ? now + Number(age) : Number.isNaN(date) ? undefined : date,
      secure: values.has("secure"),
      httpOnly: values.has("httponly"),
      version: Number(values.get("version") === "1"),
      discard: values.has("discard"),
      comment: values.get("comment"),
      commentURL: values.get("commenturl"),
      ports: portList(values.get("port")),
    });
  }
  return cookies;
}

export function installCookies(ctx: FoundationContext): void {
  const { method, string, text, h } = ctx;
  const cls = ctx.hostClass(COOKIE, "NSObject");
  const cookies = new Map<number, Cookie>();
  const get = (self: number): Cookie => {
    const cookie = cookies.get(self);
    if (!cookie) throw new Error("NSHTTPCookie is not initialized.");
    return cookie;
  };
  const create = (cookie: Cookie): number => {
    const pointer = ctx.alloc(cls);
    cookies.set(pointer, cookie);
    return ctx.autorelease(pointer);
  };
  method(COOKIE, true, "cookiesWithResponseHeaderFields:forURL:", (_, args) => {
    const url = ctx.state.urls.get(args(Argument.Second)),
      header = h
        .entries(args(Argument.First))
        .find(([name]) => text(name).toLowerCase() === "set-cookie");
    const parsed = url && header ? parseCookies(text(header[1]), url, now()) : [];
    return ctx.autorelease(ctx.array(parsed.map(create)));
  });
  method(COOKIE, true, "requestHeaderFieldsWithCookies:", (_, args) => {
    const value = ctx
      .items(args(Argument.First))
      .map((cookie) => `${get(cookie).name}=${get(cookie).value}`)
      .join(SEPARATOR);
    return h.property(value ? { Cookie: value } : {});
  });
  method(COOKIE, true, "cookieWithProperties:", async (_, args) => {
    const cookie = await cookieFromProperties(ctx, now(), args(Argument.First));
    return cookie ? create(cookie) : 0;
  });
  method(COOKIE, false, "initWithProperties:", async (self, args) => {
    const cookie = await cookieFromProperties(ctx, now(), args(Argument.First));
    if (cookie) cookies.set(self, cookie);
    else ctx.destroy(self);
    return cookie ? self : 0;
  });
  for (const field of ["name", "value", "domain", "path"] as const)
    method(COOKIE, false, field, (self) => string(get(self)[field]));
  method(COOKIE, false, "expiresDate", (self) => {
    const { expires } = get(self);
    return expires === undefined ? 0 : h.date(expires);
  });
  method(COOKIE, false, "isSecure", (self) => Number(get(self).secure));
  method(COOKIE, false, "isHTTPOnly", (self) => Number(get(self).httpOnly));
  method(COOKIE, false, "isSessionOnly", (self) =>
    Number(get(self).discard || get(self).expires === undefined),
  );
  method(COOKIE, false, "version", (self) => get(self).version);
  method(COOKIE, false, "comment", (self) => {
    const { comment } = get(self);
    return comment === undefined ? 0 : string(comment);
  });
  method(COOKIE, false, "commentURL", (self) => {
    const { commentURL } = get(self);
    return commentURL && URL.canParse(commentURL) ? h.url(new URL(commentURL)) : 0;
  });
  method(COOKIE, false, "portList", (self) => {
    const { ports } = get(self);
    return ports.length ? h.property(ports) : 0;
  });
  method(COOKIE, false, "properties", (self) => propertiesOf(ctx, get(self)));
  method(COOKIE, false, "copy", ctx.retain);
  method(COOKIE, false, "dealloc", (self) => {
    cookies.delete(self);
    ctx.destroy(self);
  });
}
