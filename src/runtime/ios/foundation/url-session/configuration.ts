import { doubleBits, doubleFromBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import type { FoundationContext } from "../host/types";
import {
  COOKIE_ACCEPT_MAIN_DOMAIN,
  DEFAULT_CONNECTIONS_PER_HOST,
  DEFAULT_REQUEST_TIMEOUT,
  DEFAULT_RESOURCE_TIMEOUT,
  EPHEMERAL_CACHE_BYTES,
  SessionClass,
  TLS_1_0,
  TLS_1_2,
} from "./constants";

const CONFIGURATION = SessionClass.Configuration;
type Kind = "object" | "number" | "double";
interface Property {
  readonly key: string;
  readonly getter: string;
  readonly setter: string;
  readonly kind: Kind;
  readonly fallback: number;
  /** Shared object returned until the app sets one: a class and its singleton selector. */
  readonly shared?: readonly [string, string];
}
const PROPERTIES: readonly Property[] = [
  {
    key: "requestCachePolicy",
    getter: "requestCachePolicy",
    setter: "setRequestCachePolicy:",
    kind: "number",
    fallback: 0,
  },
  {
    key: "timeoutRequest",
    getter: "timeoutIntervalForRequest",
    setter: "setTimeoutIntervalForRequest:",
    kind: "double",
    fallback: DEFAULT_REQUEST_TIMEOUT,
  },
  {
    key: "timeoutResource",
    getter: "timeoutIntervalForResource",
    setter: "setTimeoutIntervalForResource:",
    kind: "double",
    fallback: DEFAULT_RESOURCE_TIMEOUT,
  },
  {
    key: "networkServiceType",
    getter: "networkServiceType",
    setter: "setNetworkServiceType:",
    kind: "number",
    fallback: 0,
  },
  {
    key: "cellular",
    getter: "allowsCellularAccess",
    setter: "setAllowsCellularAccess:",
    kind: "number",
    fallback: 1,
  },
  {
    key: "discretionary",
    getter: "isDiscretionary",
    setter: "setDiscretionary:",
    kind: "number",
    fallback: 0,
  },
  {
    key: "launchEvents",
    getter: "sessionSendsLaunchEvents",
    setter: "setSessionSendsLaunchEvents:",
    kind: "number",
    fallback: 0,
  },
  {
    key: "proxy",
    getter: "connectionProxyDictionary",
    setter: "setConnectionProxyDictionary:",
    kind: "object",
    fallback: 0,
  },
  {
    key: "tlsMinimum",
    getter: "TLSMinimumSupportedProtocol",
    setter: "setTLSMinimumSupportedProtocol:",
    kind: "number",
    fallback: TLS_1_0,
  },
  {
    key: "tlsMaximum",
    getter: "TLSMaximumSupportedProtocol",
    setter: "setTLSMaximumSupportedProtocol:",
    kind: "number",
    fallback: TLS_1_2,
  },
  {
    key: "pipelining",
    getter: "HTTPShouldUsePipelining",
    setter: "setHTTPShouldUsePipelining:",
    kind: "number",
    fallback: 0,
  },
  {
    key: "setCookies",
    getter: "HTTPShouldSetCookies",
    setter: "setHTTPShouldSetCookies:",
    kind: "number",
    fallback: 1,
  },
  {
    key: "cookiePolicy",
    getter: "HTTPCookieAcceptPolicy",
    setter: "setHTTPCookieAcceptPolicy:",
    kind: "number",
    fallback: COOKIE_ACCEPT_MAIN_DOMAIN,
  },
  {
    key: "headers",
    getter: "HTTPAdditionalHeaders",
    setter: "setHTTPAdditionalHeaders:",
    kind: "object",
    fallback: 0,
  },
  {
    key: "connections",
    getter: "HTTPMaximumConnectionsPerHost",
    setter: "setHTTPMaximumConnectionsPerHost:",
    kind: "number",
    fallback: DEFAULT_CONNECTIONS_PER_HOST,
  },
  {
    key: "cookies",
    getter: "HTTPCookieStorage",
    setter: "setHTTPCookieStorage:",
    kind: "object",
    fallback: 0,
    shared: ["NSHTTPCookieStorage", "sharedHTTPCookieStorage"],
  },
  {
    key: "credentials",
    getter: "URLCredentialStorage",
    setter: "setURLCredentialStorage:",
    kind: "object",
    fallback: 0,
    shared: ["NSURLCredentialStorage", "sharedCredentialStorage"],
  },
  {
    key: "cache",
    getter: "URLCache",
    setter: "setURLCache:",
    kind: "object",
    fallback: 0,
    shared: ["NSURLCache", "sharedURLCache"],
  },
  {
    key: "protocols",
    getter: "protocolClasses",
    setter: "setProtocolClasses:",
    kind: "object",
    fallback: 0,
  },
];
interface Record {
  readonly identifier: number;
  readonly ephemeral: boolean;
  readonly values: Map<string, number>;
}
/** NSURLSessionConfiguration objects: settings are stored and handed to the session that copies them. */
export class Configurations {
  private readonly records = new Map<number, Record>();
  constructor(private readonly ctx: FoundationContext) {}

  private record(self: number): Record {
    const found = this.records.get(self);
    if (!found) throw new Error("Unknown NSURLSessionConfiguration");
    return found;
  }
  create(cls: number, identifier: number, ephemeral: boolean): number {
    const pointer = this.ctx.alloc(cls);
    const copied = identifier ? this.ctx.retain(identifier) : 0;
    this.records.set(pointer, { identifier: copied, ephemeral, values: new Map() });
    return this.ctx.autorelease(pointer);
  }
  identifier(self: number): number {
    return this.record(self).identifier;
  }
  isEphemeral(self: number): boolean {
    return this.record(self).ephemeral;
  }
  number(self: number, key: string): number {
    const property = PROPERTIES.find((entry) => entry.key === key);
    return this.record(self).values.get(key) ?? property?.fallback ?? 0;
  }
  private async shared(self: number, property: Property): Promise<number> {
    const { ephemeral } = this.record(self);
    if (ephemeral) {
      if (property.key !== "cache") return 0;
      return this.ctx.autorelease(await this.ephemeralCache());
    }
    const [cls, selector] = property.shared ?? [];
    if (!cls || !selector) return 0;
    const value = await this.ctx.send(this.ctx.h.classPointer(cls), selector);
    return typeof value === "number" ? value : 0;
  }
  private async ephemeralCache(): Promise<number> {
    const raw = await this.ctx.send(this.ctx.h.classPointer("NSURLCache"), "alloc");
    const cache = typeof raw === "number" ? raw : 0;
    await this.ctx.send(cache, "initWithMemoryCapacity:diskCapacity:diskPath:", [
      EPHEMERAL_CACHE_BYTES,
      0,
      0,
    ]);
    return cache;
  }
  private async setObject(record: Record, key: string, value: number): Promise<void> {
    const old = record.values.get(key);
    record.values.set(key, value ? this.ctx.retain(value) : 0);
    if (old) await this.ctx.release(old);
  }
  async copy(self: number): Promise<number> {
    const source = this.record(self);
    const pointer = this.ctx.alloc(this.ctx.h.classPointer(CONFIGURATION));
    const values = new Map<string, number>();
    for (const property of PROPERTIES) {
      const value = source.values.get(property.key);
      if (value === undefined) continue;
      values.set(
        property.key,
        property.kind === "object" && value ? this.ctx.retain(value) : value,
      );
    }
    const identifier = source.identifier ? this.ctx.retain(source.identifier) : 0;
    this.records.set(pointer, { identifier, ephemeral: source.ephemeral, values });
    return pointer;
  }
  async destroy(self: number): Promise<void> {
    const record = this.records.get(self);
    this.records.delete(self);
    if (record?.identifier) await this.ctx.release(record.identifier);
    for (const property of PROPERTIES) {
      const value = record?.values.get(property.key);
      if (property.kind === "object" && value) await this.ctx.release(value);
    }
    this.ctx.destroy(self);
  }
  private installConstructors(): void {
    const { method } = this.ctx;
    method(CONFIGURATION, true, "defaultSessionConfiguration", (cls) => this.create(cls, 0, false));
    method(CONFIGURATION, true, "ephemeralSessionConfiguration", (cls) =>
      this.create(cls, 0, true),
    );
    method(CONFIGURATION, true, "backgroundSessionConfiguration:", (cls, args) => {
      const identifier = args(Argument.First);
      if (!identifier || !this.ctx.text(identifier))
        throw new GuestRaise(
          ExceptionName.InvalidArgument,
          "*** +[NSURLSessionConfiguration backgroundSessionConfiguration:]: identifier cannot be nil or empty",
        );
      return this.create(cls, identifier, false);
    });
    method(CONFIGURATION, false, "identifier", (self) => this.identifier(self));
    for (const selector of ["copy", "copyWithZone:"])
      method(CONFIGURATION, false, selector, (self) => this.copy(self));
    method(CONFIGURATION, false, "dealloc", (self) => this.destroy(self));
  }
  install(): void {
    const { method } = this.ctx;
    this.installConstructors();
    for (const property of PROPERTIES) {
      method(CONFIGURATION, false, property.getter, async (self) => {
        const stored = this.record(self).values.get(property.key);
        if (property.kind === "double")
          return doubleBits(stored === undefined ? property.fallback : Number(stored));
        if (stored !== undefined || property.kind !== "object")
          return stored ?? this.number(self, property.key);
        return this.shared(self, property);
      });
      method(CONFIGURATION, false, property.setter, async (self, args) => {
        const record = this.record(self);
        if (property.kind === "object")
          await this.setObject(record, property.key, args(Argument.First));
        else if (property.kind === "double")
          record.values.set(property.key, doubleFromBits(args(Argument.First), args(1)));
        else record.values.set(property.key, args(Argument.First));
      });
    }
  }
}
