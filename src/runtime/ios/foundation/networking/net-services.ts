import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import { installServiceBrowser } from "./service-browser";

const SERVICE = "NSNetService";
const MAX_RECORD = 255;
const EQUALS_SIGN = "=".charCodeAt(0);
/** NSNetServicesUnknownError. */
const UNKNOWN_ERROR = -72000;
/** kCFStreamErrorDomainNetServices. */
const ERROR_DOMAIN = 10;
const DID_NOT_PUBLISH = "netService:didNotPublish:";
const DID_NOT_RESOLVE = "netService:didNotResolve:";

interface Service {
  readonly domain: string;
  readonly type: string;
  readonly name: string;
  readonly port: number;
  delegate: number;
  record: number;
  peerToPeer: boolean;
}

/** Encodes a DNS TXT record: length-prefixed "key=value" strings. */
export function encodeTextRecord(
  entries: readonly (readonly [string, Uint8Array])[],
): Uint8Array | undefined {
  const bytes: number[] = [];
  for (const [key, value] of entries) {
    const item = [...new TextEncoder().encode(`${key}=`), ...value];
    if (item.length > MAX_RECORD) return undefined;
    bytes.push(item.length, ...item);
  }
  return Uint8Array.from(bytes.length ? bytes : [0]);
}

/** The values of a DNS TXT record by key; a key without "=" has an empty value. */
export function decodeTextRecord(bytes: Uint8Array): Record<string, Uint8Array> {
  const result: Record<string, Uint8Array> = {};
  for (let at = 0; at < bytes.length;) {
    const end = at + 1 + (bytes[at] ?? 0);
    const item = bytes.subarray(at + 1, end);
    const equals = item.indexOf(EQUALS_SIGN);
    const key = new TextDecoder().decode(equals < 0 ? item : item.subarray(0, equals));
    if (key && !(key in result))
      result[key] = equals < 0 ? new Uint8Array() : item.slice(equals + 1);
    at = end;
  }
  return result;
}

function installTextRecords(ctx: FoundationContext, get: (self: number) => Service): void {
  const { method, text, h } = ctx;
  method(SERVICE, false, "setTXTRecordData:", async (self, args) => {
    const service = get(self),
      previous = service.record;
    service.record = ctx.retain(args(Argument.First));
    await ctx.release(previous);
    return 1;
  });
  method(SERVICE, false, "TXTRecordData", (self) => get(self).record);
  method(SERVICE, true, "dataFromTXTRecordDictionary:", (_, args) => {
    const entries = h.entries(args(Argument.First)).map(([key, value]) => {
      const content = h.plist(value);
      return [
        text(key),
        content instanceof Uint8Array ? content : new TextEncoder().encode(String(content)),
      ] as const;
    });
    const record = encodeTextRecord(entries);
    return record ? h.property(record) : 0;
  });
  method(SERVICE, true, "dictionaryFromTXTRecordData:", (_, args) => {
    const record = args(Argument.First) ? h.plist(args(Argument.First)) : undefined;
    return record instanceof Uint8Array ? h.property(decodeTextRecord(record)) : 0;
  });
}

/** Bonjour services: no local network is reachable, so publishing and resolving report failure. */
export function installNetServices(ctx: FoundationContext): void {
  const { method, text, string, h } = ctx;
  ctx.hostClass(SERVICE, "NSObject");
  const services = new Map<number, Service>();
  const get = (self: number): Service => {
    const service = services.get(self);
    if (!service) throw new Error("NSNetService is not initialized.");
    return service;
  };
  for (const [selector, hasPort] of [
    ["initWithDomain:type:name:port:", true],
    ["initWithDomain:type:name:", false],
  ] as const)
    method(SERVICE, false, selector, (self, args) => {
      services.set(self, {
        domain: text(args(Argument.First)),
        type: text(args(Argument.Second)),
        name: text(args(Argument.Third)),
        port: hasPort ? args(Argument.Fourth) : -1,
        delegate: 0,
        record: 0,
        peerToPeer: false,
      });
      return self;
    });
  for (const field of ["domain", "type", "name"] as const)
    method(SERVICE, false, field, (self) => string(get(self)[field]));
  method(SERVICE, false, "port", (self) => get(self).port);
  method(SERVICE, false, "delegate", (self) => get(self).delegate);
  method(SERVICE, false, "setDelegate:", (self, args) => {
    get(self).delegate = args(Argument.First);
  });
  const report = async (self: number, selector: string): Promise<void> => {
    const { delegate } = get(self);
    if (!delegate || !ctx.lookup(ctx.read(delegate), selector)) return;
    const details = h.property({
      NSNetServicesErrorCode: UNKNOWN_ERROR,
      NSNetServicesErrorDomain: ERROR_DOMAIN,
    });
    await ctx.send(delegate, selector, [self, details]);
  };
  for (const [selector, callback] of [
    ["publish", DID_NOT_PUBLISH],
    ["publishWithOptions:", DID_NOT_PUBLISH],
    ["resolveWithTimeout:", DID_NOT_RESOLVE],
    ["resolve", DID_NOT_RESOLVE],
  ] as const)
    method(SERVICE, false, selector, (self) => report(self, callback));
  for (const selector of [
    "stop",
    "scheduleInRunLoop:forMode:",
    "removeFromRunLoop:forMode:",
    "startMonitoring",
    "stopMonitoring",
  ])
    method(SERVICE, false, selector, () => undefined);
  installTextRecords(ctx, get);
  // Only a service that was resolved has an address, and none can be.
  method(SERVICE, false, "addresses", () => ctx.autorelease(ctx.array([])));
  method(SERVICE, false, "hostName", () => 0);
  method(SERVICE, false, "getInputStream:outputStream:", (_, args) => {
    for (const out of [args(Argument.First), args(Argument.Second)]) if (out) ctx.write(out, 0);
    return 0;
  });
  method(SERVICE, false, "includesPeerToPeer", (self) => Number(get(self).peerToPeer));
  method(SERVICE, false, "setIncludesPeerToPeer:", (self, args) => {
    get(self).peerToPeer = Boolean(args(Argument.First));
  });
  installServiceBrowser(ctx);
  method(SERVICE, false, "dealloc", async (self) => {
    const service = services.get(self);
    services.delete(self);
    if (service) await ctx.release(service.record);
    ctx.destroy(self);
  });
}
