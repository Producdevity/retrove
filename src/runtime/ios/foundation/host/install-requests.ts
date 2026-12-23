import { invocationResult } from "../operations/invocation-result";
import { readString } from "../../../memory/guest-memory";
import { installRequestHeaders } from "../http-headers";
import { installOperations } from "../operations/bindings";
import { RequestProperties } from "../url-protocol/request-properties";
import { installRequestOptions, type RequestPart } from "../url-request";
import { BLOCK_INVOKE_OFFSET } from "./constants";
import { currentThread } from "./current-thread";
import type { FoundationContext } from "./types";

const REQUEST = "NSURLRequest";
const MUTABLE_REQUEST = "NSMutableURLRequest";
interface ObjectProperty {
  readonly getter: string;
  readonly setter: string;
  readonly replaces?: string;
}
const OBJECT_PROPERTIES: readonly ObjectProperty[] = [
  { getter: "HTTPBody", setter: "setHTTPBody:", replaces: "HTTPBodyStream" },
  { getter: "HTTPBodyStream", setter: "setHTTPBodyStream:", replaces: "HTTPBody" },
  { getter: "HTTPMethod", setter: "setHTTPMethod:" },
  { getter: "mainDocumentURL", setter: "setMainDocumentURL:" },
];

export function installOperationService(ctx: FoundationContext) {
  const { cpu, method, threads, hostGate } = ctx;
  const dispatch = () => {
    const service = ctx.getDispatch();
    if (!service) throw new Error("Dispatch services are unavailable");
    return service;
  };
  const tasks = new Map<number, () => Promise<void>>();
  let gate: number | undefined;
  return installOperations({
    hostClass: ctx.hostClass,
    method,
    alloc: ctx.alloc,
    destroy: ctx.destroy,
    retain: ctx.retain,
    release: ctx.release,
    autorelease: ctx.autorelease,
    text: ctx.text,
    string: ctx.string,
    write: ctx.write,
    send: ctx.send,
    raise: ctx.h.raise,
    invocationResult: (invocation) => invocationResult(ctx, invocation),
    blocks: {
      copy: (block) => dispatch().copy(block),
      release: async (block) => {
        await dispatch().release(block);
      },
      call: (block) => ctx.callBlock(ctx.read(block + BLOCK_INVOKE_OFFSET), [block]),
    },
    isKind: ctx.isKind,
    array: ctx.array,
    items: ctx.items,
    returnType: ctx.returnType,
    selector: (pointer) => readString(cpu, pointer),
    waitMethod: (cls, name, handler) => method(cls, false, name, handler),
    currentThread: () => currentThread(ctx),
    worker: (operation, task, exited) => {
      if (!hostGate || !threads) throw new Error("Operation workers are unavailable");
      gate ??= hostGate(
        { name: "NSOperationQueue worker", library: "Foundation" },
        async (args) => {
          const pending = tasks.get(args(0));
          if (!pending) throw new Error("Unknown operation worker");
          await pending();
          return 0;
        },
      );
      tasks.set(operation, task);
      const spawned = threads.spawnDetached(gate, [operation], async () => {
        tasks.delete(operation);
        await exited();
      });
      if (!spawned) {
        tasks.delete(operation);
        throw new Error("Operation worker allocation failed");
      }
    },
  });
}

/** Object properties, with the one each replaces: a body is either data or a stream. */
function installObjectProperties(ctx: FoundationContext): RequestPart {
  const { method, state, retain, release } = ctx;
  const set = async (self: number, property: string, value: number) => {
    const properties = state.requestProperties.get(self) ?? {},
      old = properties[property];
    state.requestProperties.set(self, properties);
    properties[property] = value && retain(value);
    if (old) await release(old);
  };
  for (const { getter, setter, replaces } of OBJECT_PROPERTIES) {
    method(
      REQUEST,
      false,
      getter,
      (self) =>
        state.requestProperties.get(self)?.[getter] ??
        (getter === "HTTPMethod" ? ctx.string("GET") : 0),
    );
    method(MUTABLE_REQUEST, false, setter, async (self, args) => {
      await set(self, getter, args(0));
      if (replaces && args(0)) await set(self, replaces, 0);
    });
  }
  return {
    copy: (from, to) => {
      const properties = state.requestProperties.get(from);
      if (!properties) return;
      for (const value of Object.values(properties)) if (value) retain(value);
      state.requestProperties.set(to, { ...properties });
    },
    forget: async (self) => {
      const properties = state.requestProperties.get(self);
      state.requestProperties.delete(self);
      for (const value of Object.values(properties ?? {})) if (value) await release(value);
    },
  };
}

export function installRequestObjects(ctx: FoundationContext): RequestProperties {
  const { method, hostClass, state, retain, release, destroy, h } = ctx;
  hostClass(REQUEST, "NSObject");
  hostClass(MUTABLE_REQUEST, REQUEST);
  const setURL = async (self: number, pointer: number): Promise<void> => {
    const old = state.requests.get(self);
    state.requests.set(self, retain(pointer));
    if (old) await release(old);
  };
  const attached = new RequestProperties(ctx);
  const parts: readonly RequestPart[] = [
    installRequestOptions({
      method,
      alloc: ctx.alloc,
      autorelease: ctx.autorelease,
      setURL,
    }),
    installRequestHeaders({
      method,
      text: ctx.text,
      string: ctx.string,
      property: h.property,
      isString: (pointer) => ctx.isKind(pointer, "NSString"),
      isDictionary: (pointer) => ctx.isKind(pointer, "NSDictionary"),
      entries: h.entries,
    }),
    installObjectProperties(ctx),
    attached,
  ];
  method(MUTABLE_REQUEST, false, "setURL:", (self, args) => setURL(self, args(0)));
  method(REQUEST, false, "URL", (self) => state.requests.get(self) ?? 0);
  const copy = (self: number, className: string): number => {
    const made = ctx.alloc(h.classPointer(className)),
      url = state.requests.get(self);
    if (url !== undefined) state.requests.set(made, url && retain(url));
    for (const part of parts) part.copy(self, made);
    return made;
  };
  method(REQUEST, false, "copyWithZone:", (self) =>
    ctx.isKind(self, MUTABLE_REQUEST) ? copy(self, REQUEST) : retain(self),
  );
  method(REQUEST, false, "mutableCopyWithZone:", (self) => copy(self, MUTABLE_REQUEST));
  method(REQUEST, false, "dealloc", async (self) => {
    const url = state.requests.get(self);
    state.requests.delete(self);
    for (const part of parts) await part.forget(self);
    if (url) await release(url);
    destroy(self);
  });
  return attached;
}
