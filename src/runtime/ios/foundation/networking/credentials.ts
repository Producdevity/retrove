import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import { installCredentialStorage } from "./credential-storage";

const CREDENTIAL = "NSURLCredential";
const SPACE = "NSURLProtectionSpace";
const CHALLENGE = "NSURLAuthenticationChallenge";
const SPACE_ARGUMENTS = 5;
const CHALLENGE_ARGUMENTS = 6;
export const AuthenticationMethod = {
  Default: "NSURLAuthenticationMethodDefault",
  Basic: "NSURLAuthenticationMethodHTTPBasic",
  Digest: "NSURLAuthenticationMethodHTTPDigest",
  ServerTrust: "NSURLAuthenticationMethodServerTrust",
  ClientCertificate: "NSURLAuthenticationMethodClientCertificate",
  HTMLForm: "NSURLAuthenticationMethodHTMLForm",
  NTLM: "NSURLAuthenticationMethodNTLM",
  Negotiate: "NSURLAuthenticationMethodNegotiate",
} as const;
export const ProtectionSpaceType = {
  HTTP: "http",
  HTTPS: "https",
  FTP: "ftp",
  SOCKS: "SOCKS",
} as const;

interface Credential {
  readonly user: string;
  readonly password: string;
  readonly persistence: number;
  /** A client identity and its certificates, which TLS inside the browser never asks for. */
  readonly identity?: number;
  readonly certificates?: number;
}
export interface ProtectionSpace {
  readonly host: string;
  readonly port: number;
  readonly type: string;
  readonly realm: string;
  readonly method: string;
  readonly proxy: boolean;
}
interface Challenge {
  readonly space: number;
  readonly proposed: number;
  readonly failures: number;
  readonly response: number;
  readonly error: number;
  readonly sender: number;
}

/** Host state for one class of immutable value objects. */
export class ValueObjects<T> {
  readonly #values = new Map<number, T>();
  constructor(
    ctx: FoundationContext,
    private readonly className: string,
    release: (value: T) => Promise<void> = () => Promise.resolve(),
  ) {
    ctx.hostClass(className, "NSObject");
    ctx.method(className, false, "copy", ctx.retain);
    ctx.method(className, false, "dealloc", async (self) => {
      const value = this.#values.get(self);
      this.#values.delete(self);
      if (value !== undefined) await release(value);
      ctx.destroy(self);
    });
  }
  set(self: number, value: T): number {
    this.#values.set(self, value);
    return self;
  }
  get(self: number): T {
    const value = this.#values.get(self);
    if (value === undefined) throw new Error(`${this.className} is not initialized.`);
    return value;
  }
}

export function installCredentials(ctx: FoundationContext): void {
  const spaces = installProtectionSpaces(ctx);
  installCredentialObjects(ctx);
  installCredentialStorage(ctx, spaces);
  installChallenges(ctx);
}
function installCredentialObjects(ctx: FoundationContext): void {
  const { method, string } = ctx;
  const credentials = new ValueObjects<Credential>(ctx, CREDENTIAL, async (value) => {
    await ctx.release(value.identity ?? 0);
    await ctx.release(value.certificates ?? 0);
  });
  const optionalText = (pointer: number) => (pointer ? ctx.text(pointer) : "");
  method(CREDENTIAL, true, "credentialWithUser:password:persistence:", (cls, args) =>
    ctx.autorelease(
      credentials.set(ctx.alloc(cls), {
        user: optionalText(args(Argument.First)),
        password: optionalText(args(Argument.Second)),
        persistence: args(Argument.Third),
      }),
    ),
  );
  method(CREDENTIAL, false, "initWithUser:password:persistence:", (self, args) =>
    credentials.set(self, {
      user: optionalText(args(Argument.First)),
      password: optionalText(args(Argument.Second)),
      persistence: args(Argument.Third),
    }),
  );
  method(CREDENTIAL, true, "credentialForTrust:", (cls) =>
    ctx.autorelease(credentials.set(ctx.alloc(cls), { user: "", password: "", persistence: 0 })),
  );
  method(CREDENTIAL, false, "initWithTrust:", (self) =>
    credentials.set(self, { user: "", password: "", persistence: 0 }),
  );
  const identity = (args: (index: number) => number): Credential => ({
    user: "",
    password: "",
    identity: ctx.retain(args(Argument.First)),
    certificates: ctx.retain(args(Argument.Second)),
    persistence: args(Argument.Third),
  });
  method(CREDENTIAL, true, "credentialWithIdentity:certificates:persistence:", (cls, args) =>
    ctx.autorelease(credentials.set(ctx.alloc(cls), identity(args))),
  );
  method(CREDENTIAL, false, "initWithIdentity:certificates:persistence:", (self, args) =>
    credentials.set(self, identity(args)),
  );
  method(CREDENTIAL, false, "identity", (self) => credentials.get(self).identity ?? 0);
  method(CREDENTIAL, false, "certificates", (self) => credentials.get(self).certificates ?? 0);
  method(CREDENTIAL, false, "user", (self) => string(credentials.get(self).user));
  method(CREDENTIAL, false, "password", (self) => string(credentials.get(self).password));
  method(CREDENTIAL, false, "hasPassword", (self) =>
    Number(Boolean(credentials.get(self).password)),
  );
  method(CREDENTIAL, false, "persistence", (self) => credentials.get(self).persistence);
}
function installProtectionSpaces(ctx: FoundationContext): ValueObjects<ProtectionSpace> {
  const { method, string, text } = ctx;
  const spaces = new ValueObjects<ProtectionSpace>(ctx, SPACE);
  for (const [selector, proxy] of [
    ["initWithHost:port:protocol:realm:authenticationMethod:", false],
    ["initWithProxyHost:port:type:realm:authenticationMethod:", true],
  ] as const)
    method(SPACE, false, selector, (self, args) => {
      const [host, port, type, realm, authentication] = Array.from(
        { length: SPACE_ARGUMENTS },
        (_, index) => args(index),
      );
      return spaces.set(self, {
        host: host ? text(host) : "",
        port: port ?? 0,
        type: type ? text(type) : "",
        realm: realm ? text(realm) : "",
        method: authentication ? text(authentication) : AuthenticationMethod.Default,
        proxy,
      });
    });
  method(SPACE, false, "host", (self) => string(spaces.get(self).host));
  method(SPACE, false, "port", (self) => spaces.get(self).port);
  method(SPACE, false, "realm", (self) => {
    const { realm } = spaces.get(self);
    return realm ? string(realm) : 0;
  });
  method(SPACE, false, "authenticationMethod", (self) => string(spaces.get(self).method));
  method(SPACE, false, "isProxy", (self) => Number(spaces.get(self).proxy));
  method(SPACE, false, "protocol", (self) => {
    const { proxy, type } = spaces.get(self);
    return proxy ? 0 : string(type);
  });
  method(SPACE, false, "proxyType", (self) => {
    const { proxy, type } = spaces.get(self);
    return proxy ? string(type) : 0;
  });
  method(SPACE, false, "receivesCredentialSecurely", (self) => {
    const { type, method: authentication } = spaces.get(self);
    return Number(
      type === ProtectionSpaceType.HTTPS || authentication === AuthenticationMethod.Digest,
    );
  });
  // No TLS connection is ever made, so there is no server trust to evaluate.
  for (const selector of ["serverTrust", "distinguishedNames"])
    method(SPACE, false, selector, () => 0);
  return spaces;
}
function installChallenges(ctx: FoundationContext): void {
  const { method } = ctx;
  const challenges = new ValueObjects<Challenge>(ctx, CHALLENGE, async (value) => {
    for (const held of [value.space, value.proposed, value.response, value.error, value.sender])
      await ctx.release(held);
  });
  method(
    CHALLENGE,
    false,
    "initWithProtectionSpace:proposedCredential:previousFailureCount:failureResponse:error:sender:",
    (self, args) => {
      const [space = 0, proposed = 0, failures = 0, response = 0, error = 0, sender = 0] =
        Array.from({ length: CHALLENGE_ARGUMENTS }, (_, index) => args(index));
      for (const held of [space, proposed, response, error, sender]) ctx.retain(held);
      return challenges.set(self, { space, proposed, failures, response, error, sender });
    },
  );
  method(CHALLENGE, false, "initWithAuthenticationChallenge:sender:", (self, args) => {
    const copy = { ...challenges.get(args(Argument.First)), sender: args(Argument.Second) };
    for (const held of [copy.space, copy.proposed, copy.response, copy.error, copy.sender])
      ctx.retain(held);
    return challenges.set(self, copy);
  });
  for (const [selector, field] of [
    ["protectionSpace", "space"],
    ["proposedCredential", "proposed"],
    ["previousFailureCount", "failures"],
    ["failureResponse", "response"],
    ["error", "error"],
    ["sender", "sender"],
  ] as const)
    method(CHALLENGE, false, selector, (self) => challenges.get(self)[field]);
}
