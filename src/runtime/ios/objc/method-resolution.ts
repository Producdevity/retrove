import type { ClassRegistry } from "./class-registry";
import type { GuestAccess } from "./guest-access";
import type { HostResult } from "./host";
import type { MethodValue } from "./runtime-types";

export const FORWARDING_TARGET = "forwardingTargetForSelector:";
export const FORWARD_INVOCATION = "forwardInvocation:";
const Resolver = { Instance: "resolveInstanceMethod:", Class: "resolveClassMethod:" } as const;
type Send = (self: number, name: string, args?: number[]) => Promise<HostResult>;

/** NSObject's own versions of the miss-path hooks; a class "has" a hook only by overriding it. */
const rootDefaults = new WeakSet<object>();
export function rootDefault<T extends object>(implementation: T): T {
  rootDefaults.add(implementation);
  return implementation;
}
/** Marks a wrapper of a root default as a root default too. */
export function sameDefault<T extends object>(original: object, wrapper: T): T {
  if (rootDefaults.has(original)) rootDefaults.add(wrapper);
  return wrapper;
}
export interface MethodResolution {
  /** The class's own implementation of a miss-path hook, or null when only NSObject's exists. */
  readonly overridden: (start: number, name: string) => MethodValue | null;
  /** Gives +resolveInstanceMethod: or +resolveClassMethod: one chance to add the method. */
  readonly resolve: (start: number, name: string, send: Send) => Promise<MethodValue | null>;
  /** The object -forwardingTargetForSelector: names, or 0 when the message stays here. */
  readonly forwardingTarget: (
    start: number,
    self: number,
    selector: number,
    send: Send,
  ) => Promise<number>;
  /** respondsToSelector: semantics, including a method a resolver adds. */
  readonly responds: (start: number, name: string, send: Send) => Promise<boolean>;
}
/** What happens when a lookup finds no method, kept off objc_msgSend's fast path. */
export function methodResolution(registry: ClassRegistry, { read }: GuestAccess): MethodResolution {
  const overridden: MethodResolution["overridden"] = (start, name) => {
    const implementation = registry.lookup(start, name);
    if (!implementation) return null;
    return typeof implementation !== "number" && rootDefaults.has(implementation)
      ? null
      : implementation;
  };
  const resolve: MethodResolution["resolve"] = async (start, name, send) => {
    const info = registry.classes.get(start);
    if (!info) return null;
    const resolver = info.isMeta ? Resolver.Class : Resolver.Instance;
    if (!overridden(read(info.owner), resolver)) return null;
    await send(info.owner, resolver, [registry.selector(name)]);
    return registry.lookup(start, name);
  };
  return {
    overridden,
    resolve,
    forwardingTarget: async (start, self, selector, send) => {
      if (!overridden(start, FORWARDING_TARGET)) return 0;
      const target = await send(self, FORWARDING_TARGET, [selector]);
      return typeof target === "number" && target !== self ? target : 0;
    },
    responds: async (start, name, send) =>
      Boolean(registry.lookup(start, name) ?? (await resolve(start, name, send))),
  };
}
