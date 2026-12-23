import { WORD_BYTES } from "../abi/scalars";
import { Argument, type GuestArguments } from "../objc/host";
import { offeredChallenges, Scheme, strongest, type AuthenticationChallenge } from "./challenges";
import { credentialHeader } from "./credentials";
import type { CFNetworkHost } from "./host";
import type { HttpMessage } from "./http-message";

const CLASS = "_CFHTTPAuthentication";
type Functions = Record<string, (args: GuestArguments) => unknown>;
/** kCFStreamErrorDomainHTTP and its CFStreamErrorHTTPAuthentication codes. */
const HTTP_ERROR_DOMAIN = 4;
const AuthenticationError = {
  TypeUnsupported: -1000,
  BadUserName: -1001,
  BadPassword: -1002,
} as const;
const CredentialKey = {
  UserName: "kCFHTTPAuthenticationUsername",
  Password: "kCFHTTPAuthenticationPassword",
} as const;
const PROXY_STATUS = 407;
const BOOLEAN_MASK = 0xff;
/** Argument positions of CFHTTPMessageAddAuthentication after the request and the response. */
const Add = { User: 2, Password: 3, Scheme: 4, Proxy: 5 } as const;

interface Authentication extends AuthenticationChallenge {
  readonly proxy: boolean;
  /** How many requests used the challenge, which digest answers count. */
  uses: number;
}
const headerName = (proxy: boolean): string => (proxy ? "Proxy-Authorization" : "Authorization");

/** Answers a challenge on a request; false for a scheme that needs a conversation. */
function answer(
  request: HttpMessage,
  challenge: Authentication,
  user: string,
  password: string,
): boolean {
  const value = credentialHeader(request, challenge, user, password, ++challenge.uses);
  if (value !== undefined) request.setHeader(headerName(challenge.proxy), value);
  return value !== undefined;
}

/** CFHTTPAuthentication objects read from a response's challenge header, and credentials. */
export function authenticationFunctions(
  host: CFNetworkHost,
  message: (pointer: number) => HttpMessage,
): Functions {
  const klass = host.hostClass(CLASS, "NSObject");
  const all = new Map<number, Authentication>();
  host.method(CLASS, false, "dealloc", (self) => {
    all.delete(self);
    host.destroy(self);
  });
  const get = (args: GuestArguments) => all.get(args(Argument.First));
  const copy = (value: string | undefined) =>
    value === undefined ? 0 : host.retain(host.string(value));
  return {
    ...credentialFunctions(host, message, (pointer) => all.get(pointer)),
    _CFHTTPAuthenticationCreateFromResponse: (args) => {
      const response = message(args(Argument.Second));
      const challenge = strongest(offeredChallenges(response));
      if (!challenge) return 0;
      const pointer = host.alloc(klass);
      all.set(pointer, { ...challenge, proxy: response.status === PROXY_STATUS, uses: 0 });
      return pointer;
    },
    _CFHTTPAuthenticationIsValid: (args) => Number(Boolean(get(args))),
    _CFHTTPAuthenticationCopyMethod: (args) => copy(get(args)?.scheme),
    _CFHTTPAuthenticationCopyRealm: (args) => copy(get(args)?.parameters.get("realm")),
    _CFHTTPAuthenticationRequiresAccountDomain: (args) => Number(get(args)?.scheme === Scheme.NTLM),
    _CFHTTPAuthenticationRequiresOrderedRequests: (args) =>
      Number(get(args)?.scheme === Scheme.NTLM),
    _CFHTTPAuthenticationRequiresUserNameAndPassword: (args) => Number(Boolean(get(args))),
    // A response alone does not tell its server, so only the domains it lists can rule a URL out.
    _CFHTTPAuthenticationAppliesToRequest: (args) => {
      const authentication = get(args),
        { url } = message(args(Argument.Second));
      if (!authentication) return 0;
      const { domains } = authentication;
      return Number(!domains.length || domains.some((domain) => covers(domain, url)));
    },
    _CFHTTPAuthenticationCopyDomains: async (args) => {
      const urls: number[] = [];
      for (const domain of get(args)?.domains ?? []) urls.push(await host.ownedURL(domain));
      const array = host.ownedArray(urls.filter(Boolean));
      for (const url of urls) if (url) await host.release(url);
      return array;
    },
  };
}
/** Whether a URL is below a domain, which is a URL or a path on the same server. */
function covers(domain: string, url: string): boolean {
  if (!domain.startsWith("/")) return url.startsWith(domain);
  return URL.canParse(url) && new URL(url).pathname.startsWith(domain);
}

function credentialFunctions(
  host: CFNetworkHost,
  message: (pointer: number) => HttpMessage,
  get: (pointer: number) => Authentication | undefined,
): Functions {
  const text = (pointer: number | undefined) => (pointer ? host.text(pointer) : undefined);
  const apply = (
    args: GuestArguments,
    user: string | undefined,
    password: string | undefined,
    output: number,
  ): number => {
    const fail = (code: number): number => {
      if (output) {
        host.write(output, HTTP_ERROR_DOMAIN);
        host.write(output + WORD_BYTES, code);
      }
      return 0;
    };
    const authentication = get(args(Argument.Second));
    if (!authentication) return fail(AuthenticationError.TypeUnsupported);
    if (user === undefined) return fail(AuthenticationError.BadUserName);
    if (password === undefined) return fail(AuthenticationError.BadPassword);
    const answered = answer(message(args(Argument.First)), authentication, user, password);
    return answered ? 1 : fail(AuthenticationError.TypeUnsupported);
  };
  return {
    _CFHTTPMessageAddAuthentication: (args) => {
      const response = args(Argument.Second),
        proxy = Boolean(args(Add.Proxy) & BOOLEAN_MASK),
        scheme = text(args(Add.Scheme));
      const offers = response
        ? offeredChallenges(message(response))
        : [{ scheme: Scheme.Basic, parameters: new Map<string, string>(), domains: [] }];
      const challenge = scheme
        ? offers.find((offer) => offer.scheme === scheme)
        : strongest(offers.filter((offer) => offer.scheme !== Scheme.NTLM));
      if (!challenge) return 0;
      const authentication = { ...challenge, proxy, uses: 0 };
      const user = text(args(Add.User)) ?? "",
        password = text(args(Add.Password)) ?? "";
      return Number(answer(message(args(Argument.First)), authentication, user, password));
    },
    _CFHTTPMessageApplyCredentials: (args) =>
      apply(args, text(args(Argument.Third)), text(args(Argument.Fourth)), args(Argument.Fifth)),
    _CFHTTPMessageApplyCredentialDictionary: async (args) => {
      const [dictionary, output] = [args(Argument.Third), args(Argument.Fourth)];
      const entries = dictionary ? await host.dictionaryEntries(dictionary) : [];
      const named = (name: string) => text(entries.find(([key]) => host.text(key) === name)?.[1]);
      return apply(args, named(CredentialKey.UserName), named(CredentialKey.Password), output);
    },
  };
}
