import { doubleFromBigInt } from "../../abi/scalars";
import type { FoundationContext } from "../host/types";
import { CookieProperty, portList, type Cookie } from "./cookies";

const TRUE = "TRUE";
const VERSION_ONE = "1";

/** Builds a cookie from NSHTTPCookie property keys; a name, value, path and host are required. */
export async function cookieFromProperties(
  ctx: FoundationContext,
  now: number,
  properties: number,
): Promise<Cookie | undefined> {
  const { text } = ctx;
  const values = new Map(ctx.h.entries(properties).map(([key, value]) => [text(key), value]));
  const read = (key: string): string | undefined => {
    const value = values.get(key);
    return value && ctx.isKind(value, "NSString") ? text(value) : undefined;
  };
  const link = (key: string): URL | undefined => ctx.state.urls.get(values.get(key) ?? 0);
  const name = read(CookieProperty.Name),
    value = read(CookieProperty.Value),
    path = read(CookieProperty.Path),
    origin = link(CookieProperty.OriginURL),
    domain = read(CookieProperty.Domain) ?? origin?.hostname;
  if (!name || value === undefined || !path || !domain) return undefined;
  const date = values.get(CookieProperty.Expires),
    age = read(CookieProperty.MaximumAge);
  const version = Number(read(CookieProperty.Version) === VERSION_ONE);
  let expires = age ? now + Number(age) : undefined;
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
    version,
    discard: read(CookieProperty.Discard) === TRUE,
    comment: read(CookieProperty.Comment),
    commentURL: link(CookieProperty.CommentURL)?.href ?? read(CookieProperty.CommentURL),
    ports: portList(read(CookieProperty.Port)),
  };
}

/** The dictionary -[NSHTTPCookie initWithProperties:] would rebuild the cookie from. */
export function propertiesOf(ctx: FoundationContext, cookie: Cookie): number {
  const { h, string } = ctx;
  const pairs: [string, number][] = [
    [CookieProperty.Name, string(cookie.name)],
    [CookieProperty.Value, string(cookie.value)],
    [CookieProperty.Domain, string(cookie.domain)],
    [CookieProperty.Path, string(cookie.path)],
  ];
  if (cookie.expires !== undefined) pairs.push([CookieProperty.Expires, h.date(cookie.expires)]);
  if (cookie.secure) pairs.push([CookieProperty.Secure, string(TRUE)]);
  if (cookie.discard) pairs.push([CookieProperty.Discard, string(TRUE)]);
  if (cookie.version) pairs.push([CookieProperty.Version, string(String(cookie.version))]);
  if (cookie.comment !== undefined) pairs.push([CookieProperty.Comment, string(cookie.comment)]);
  if (cookie.commentURL && URL.canParse(cookie.commentURL))
    pairs.push([CookieProperty.CommentURL, h.url(new URL(cookie.commentURL))]);
  if (cookie.ports.length) pairs.push([CookieProperty.Port, string(cookie.ports.join(","))]);
  return ctx.autorelease(
    h.dictionary(
      h.classPointer("NSDictionary"),
      pairs.map(([key, value]) => [string(key), value] as const),
    ),
  );
}
