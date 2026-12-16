import { Argument, type GuestArguments } from "../objc/host";
import type { CFNetworkHost } from "./host";
import type { HttpMessage } from "./http-message";

const CLASS = "_CFHTTPAuthentication";
const Scheme = { Basic: "Basic", Digest: "Digest", NTLM: "NTLM" } as const;
const CHALLENGE_HEADERS: Readonly<Record<number, string>> = {
  401: "WWW-Authenticate",
  407: "Proxy-Authenticate",
};
const CHALLENGE = /(Basic|Digest|NTLM)\b([^]*?)(?=,\s*(?:Basic|Digest|NTLM)\b|$)/giu;
const REALM = /realm\s*=\s*"((?:\\.|[^"\\])*)"/iu;

export interface AuthenticationChallenge {
  readonly scheme: string;
  readonly realm: string | undefined;
}
/** The strongest scheme a 401 or 407 response offers. */
export function parseChallenge(response: HttpMessage): AuthenticationChallenge | undefined {
  const header = response.header(CHALLENGE_HEADERS[response.status] ?? "");
  const offers = new Map(
    Array.from((header ?? "").matchAll(CHALLENGE), ([, scheme = "", details = ""]) => [
      scheme.toLowerCase(),
      REALM.exec(details)?.[1]?.replace(/\\(.)/gu, "$1"),
    ]),
  );
  const scheme = [Scheme.Digest, Scheme.NTLM, Scheme.Basic].find((name) =>
    offers.has(name.toLowerCase()),
  );
  return scheme && { scheme, realm: offers.get(scheme.toLowerCase()) };
}

/** CFHTTPAuthentication objects read from a response's challenge header. */
export function authenticationFunctions(
  host: CFNetworkHost,
  message: (pointer: number) => HttpMessage,
): Record<string, (args: GuestArguments) => unknown> {
  const klass = host.hostClass(CLASS, "NSObject");
  const challenges = new Map<number, AuthenticationChallenge>();
  host.method(CLASS, false, "dealloc", (self) => {
    challenges.delete(self);
    host.destroy(self);
  });
  const get = (args: GuestArguments) => challenges.get(args(Argument.First));
  const copy = (value: string | undefined) =>
    value === undefined ? 0 : host.retain(host.string(value));
  return {
    _CFHTTPAuthenticationCreateFromResponse: (args) => {
      const challenge = parseChallenge(message(args(Argument.Second)));
      if (!challenge) return 0;
      const pointer = host.alloc(klass);
      challenges.set(pointer, challenge);
      return pointer;
    },
    _CFHTTPAuthenticationIsValid: (args) => Number(Boolean(get(args))),
    _CFHTTPAuthenticationCopyMethod: (args) => copy(get(args)?.scheme),
    _CFHTTPAuthenticationCopyRealm: (args) => copy(get(args)?.realm),
    _CFHTTPAuthenticationRequiresAccountDomain: (args) => Number(get(args)?.scheme === Scheme.NTLM),
    _CFHTTPAuthenticationRequiresUserNameAndPassword: (args) => Number(Boolean(get(args))),
  };
}
