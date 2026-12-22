import { Argument } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import type { FoundationContext } from "../host/types";
import type { RequestProperties } from "./request-properties";
import { PROTOCOL_CLASS, Transfers } from "./transfers";

const BOOL_MASK = 0xff;
interface ProtocolRecord {
  readonly request: number;
  readonly cachedResponse: number;
  readonly client: number;
}
const abstract = (selector: string): GuestRaise =>
  new GuestRaise(
    ExceptionName.InvalidArgument,
    `${selector} is only defined for the abstract class ${PROTOCOL_CLASS}; a subclass must implement it`,
  );

export function installURLProtocol(
  ctx: FoundationContext,
  properties: RequestProperties,
): Transfers {
  ctx.hostClass(PROTOCOL_CLASS, "NSObject");
  const transfers = new Transfers(ctx);
  installRegistration(ctx, transfers);
  installProperties(ctx, properties);
  installInstances(ctx);
  return transfers;
}
function installRegistration(ctx: FoundationContext, transfers: Transfers): void {
  const { method, send } = ctx;
  method(PROTOCOL_CLASS, true, "registerClass:", async (_cls, args) => {
    const cls = args(Argument.First),
      base = ctx.h.classPointer(PROTOCOL_CLASS);
    if (!cls || !(Number(await send(cls, "isSubclassOfClass:", [base])) & BOOL_MASK)) return 0;
    transfers.register(cls);
    return 1;
  });
  method(PROTOCOL_CLASS, true, "unregisterClass:", (_cls, args) =>
    transfers.unregister(args(Argument.First)),
  );
  for (const selector of ["canInitWithRequest:", "canonicalRequestForRequest:"])
    method(PROTOCOL_CLASS, true, selector, () => {
      throw abstract(`+${selector}`);
    });
  method(PROTOCOL_CLASS, true, "requestIsCacheEquivalent:toRequest:", (_cls, args) => {
    const address = (request: number) =>
      ctx.state.urls.get(ctx.state.requests.get(request) ?? 0)?.href;
    const url = address(args(Argument.First));
    return Number(url !== undefined && url === address(args(Argument.Second)));
  });
}
function installProperties(ctx: FoundationContext, properties: RequestProperties): void {
  const { method, text } = ctx;
  method(PROTOCOL_CLASS, true, "propertyForKey:inRequest:", (_cls, args) =>
    properties.get(args(Argument.Second), text(args(Argument.First))),
  );
  method(PROTOCOL_CLASS, true, "setProperty:forKey:inRequest:", (_cls, args) =>
    properties.set(args(Argument.Third), text(args(Argument.Second)), args(Argument.First)),
  );
  method(PROTOCOL_CLASS, true, "removePropertyForKey:inRequest:", (_cls, args) =>
    properties.set(args(Argument.Second), text(args(Argument.First)), 0),
  );
}
function installInstances(ctx: FoundationContext): void {
  const { method, retain } = ctx;
  const records = new Map<number, ProtocolRecord>();
  const kept = (object: number) => object && retain(object);
  method(PROTOCOL_CLASS, false, "initWithRequest:cachedResponse:client:", (self, args) => {
    records.set(self, {
      request: kept(args(Argument.First)),
      cachedResponse: kept(args(Argument.Second)),
      client: kept(args(Argument.Third)),
    });
    return self;
  });
  for (const part of ["request", "cachedResponse", "client"] as const)
    method(PROTOCOL_CLASS, false, part, (self) => records.get(self)?.[part] ?? 0);
  for (const selector of ["startLoading", "stopLoading"])
    method(PROTOCOL_CLASS, false, selector, () => {
      throw abstract(`-${selector}`);
    });
  method(PROTOCOL_CLASS, false, "dealloc", async (self) => {
    const record = records.get(self);
    records.delete(self);
    for (const object of record ? [record.request, record.cachedResponse, record.client] : [])
      if (object) await ctx.release(object);
    ctx.destroy(self);
  });
}
