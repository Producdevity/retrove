import { doubleFromBigInt } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";

const COOKIE = "NSHTTPCookie";
const SECOND_MS = 1000;
const SEPARATOR = "; ";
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
}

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
    const cookie = await fromProperties(ctx, args(Argument.First));
    return cookie ? create(cookie) : 0;
  });
  method(COOKIE, false, "initWithProperties:", async (self, args) => {
    const cookie = await fromProperties(ctx, args(Argument.First));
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
  method(COOKIE, false, "isSessionOnly", (self) => Number(get(self).expires === undefined));
  method(COOKIE, false, "version", () => 0);
  method(COOKIE, false, "copy", ctx.retain);
  method(COOKIE, false, "dealloc", (self) => {
    cookies.delete(self);
    ctx.destroy(self);
  });
}
const now = (): number => Date.now() / SECOND_MS;

/** Builds a cookie from NSHTTPCookie property keys; a name, value, path and host are required. */
async function fromProperties(
  ctx: FoundationContext,
  properties: number,
): Promise<Cookie | undefined> {
  const { text } = ctx;
  const values = new Map(ctx.h.entries(properties).map(([key, value]) => [text(key), value]));
  const read = (key: string): string | undefined => {
    const value = values.get(key);
    return value && ctx.isKind(value, "NSString") ? text(value) : undefined;
  };
  const name = read(CookieProperty.Name),
    value = read(CookieProperty.Value),
    path = read(CookieProperty.Path),
    origin = ctx.state.urls.get(values.get(CookieProperty.OriginURL) ?? 0),
    domain = read(CookieProperty.Domain) ?? origin?.hostname;
  if (!name || value === undefined || !path || !domain) return undefined;
  const date = values.get(CookieProperty.Expires),
    age = read(CookieProperty.MaximumAge);
  let expires = age ? now() + Number(age) : undefined;
  if (date && !age) {
    const seconds = await ctx.send(date, "timeIntervalSince1970");
    if (typeof seconds === "bigint") expires = doubleFromBigInt(seconds);
  }
  return {
    name,
    value,
    domain,
    path,
    expires,
    secure: values.has(CookieProperty.Secure),
    httpOnly: false,
  };
}
