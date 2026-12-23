import type { HttpMessage } from "./http-message";

export const Scheme = { Basic: "Basic", Digest: "Digest", NTLM: "NTLM" } as const;
const CHALLENGE_HEADERS: Readonly<Record<number, string>> = {
  401: "WWW-Authenticate",
  407: "Proxy-Authenticate",
};
const CHALLENGE = /(Basic|Digest|NTLM)\b([^]*?)(?=,\s*(?:Basic|Digest|NTLM)\b|$)/giu;
const PARAMETER = /([\w-]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^\s,]+))/gu;

export interface AuthenticationChallenge {
  readonly scheme: string;
  /** What the server said with the scheme, by lowercase name. */
  readonly parameters: ReadonlyMap<string, string>;
  /** The URLs or paths a digest challenge says it is for. */
  readonly domains: readonly string[];
}

/** Every scheme a 401 or 407 response offers that iOS knows. */
export function offeredChallenges(response: HttpMessage): AuthenticationChallenge[] {
  const header = response.header(CHALLENGE_HEADERS[response.status] ?? "") ?? "";
  return Array.from(header.matchAll(CHALLENGE), ([, name = "", details = ""]) => {
    const parameters = new Map(
      Array.from(details.matchAll(PARAMETER), ([, key = "", quoted, plain = ""]) => [
        key.toLowerCase(),
        quoted?.replace(/\\(.)/gu, "$1") ?? plain,
      ]),
    );
    const scheme = Object.values(Scheme).find((each) => each.toLowerCase() === name.toLowerCase());
    const domains = parameters.get("domain")?.split(/\s+/u).filter(Boolean) ?? [];
    return { scheme: scheme ?? name, parameters, domains };
  });
}
export function strongest(
  offers: readonly AuthenticationChallenge[],
): AuthenticationChallenge | undefined {
  for (const scheme of [Scheme.Digest, Scheme.NTLM, Scheme.Basic]) {
    const offer = offers.find((each) => each.scheme === scheme);
    if (offer) return offer;
  }
  return undefined;
}
