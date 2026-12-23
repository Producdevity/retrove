import { md5 } from "../../../../web/vendor/noble-hashes/legacy.js";
import { Scheme, type AuthenticationChallenge } from "./challenges";
import type { HttpMessage } from "./http-message";

const HEX = 16;
const BYTE_DIGITS = 2;
const COUNT_DIGITS = 8;
const CLIENT_NONCE_BYTES = 8;
const encoder = new TextEncoder();

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(HEX).padStart(BYTE_DIGITS, "0")).join("");
const hash = (...parts: readonly string[]): string =>
  hex(
    md5
      .create()
      .update(encoder.encode(parts.join(":")))
      .digest(),
  );
const quoted = (value: string): string => `"${value.replace(/["\\]/gu, "\\$&")}"`;

/** The path and query a digest is made over. */
function requestTarget({ url }: HttpMessage): string {
  if (!URL.canParse(url)) return url || "/";
  const { pathname, search } = new URL(url);
  return pathname + search;
}

/** An RFC 2617 digest answer, or undefined for an algorithm or protection iOS does not have. */
export function digestHeader(
  request: HttpMessage,
  { parameters }: AuthenticationChallenge,
  user: string,
  password: string,
  uses: number,
  clientNonce: string,
): string | undefined {
  const algorithm = parameters.get("algorithm"),
    kind = algorithm?.toLowerCase() ?? "md5",
    protections = parameters.get("qop")?.split(/\s*,\s*/u);
  if (kind !== "md5" && kind !== "md5-sess") return undefined;
  if (protections && !protections.includes("auth")) return undefined;
  const realm = parameters.get("realm") ?? "",
    nonce = parameters.get("nonce") ?? "",
    opaque = parameters.get("opaque"),
    uri = requestTarget(request),
    count = uses.toString(HEX).padStart(COUNT_DIGITS, "0");
  const account = hash(user, realm, password);
  const secret = kind === "md5" ? account : hash(account, nonce, clientNonce);
  const target = hash(request.method, uri);
  const response = protections
    ? hash(secret, nonce, count, clientNonce, "auth", target)
    : hash(secret, nonce, target);
  const fields = [
    `username=${quoted(user)}`,
    `realm=${quoted(realm)}`,
    `nonce=${quoted(nonce)}`,
    `uri=${quoted(uri)}`,
    `response="${response}"`,
  ];
  if (opaque !== undefined) fields.push(`opaque=${quoted(opaque)}`);
  if (algorithm) fields.push(`algorithm=${quoted(algorithm)}`);
  if (protections || kind !== "md5") fields.push(`cnonce="${clientNonce}"`);
  if (protections) fields.push(`nc=${count}`, `qop="auth"`);
  return `${Scheme.Digest} ${fields.join(", ")}`;
}

/** The Authorization value that answers a challenge; undefined for NTLM, which takes a connection. */
export function credentialHeader(
  request: HttpMessage,
  challenge: AuthenticationChallenge,
  user: string,
  password: string,
  uses: number,
): string | undefined {
  if (challenge.scheme === Scheme.Basic) {
    const bytes = encoder.encode(`${user}:${password}`);
    return `${Scheme.Basic} ${btoa(String.fromCharCode(...bytes))}`;
  }
  if (challenge.scheme !== Scheme.Digest) return undefined;
  const nonce = hex(crypto.getRandomValues(new Uint8Array(CLIENT_NONCE_BYTES)));
  return digestHeader(request, challenge, user, password, uses, nonce);
}
