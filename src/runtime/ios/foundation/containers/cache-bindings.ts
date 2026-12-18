import { Argument } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import type { FoundationContext } from "../host/types";
import type { BehaviourFactory } from "./behaviour";
import { ObjectCache } from "./cache";
import type { Lifetimes, WeakHolder } from "./lifetimes";
import { PointerMemory, pointerFunctionsState } from "./pointer-options";

const CACHE = "NSCache";
const BOOL_MASK = 0xff;
const WILL_EVICT = "cache:willEvictObject:";
const IS_DISCARDED = "isContentDiscarded";
interface CacheState {
  readonly cache: ObjectCache;
  readonly delegate: { pointer: number };
  name: number;
  readonly holder: WeakHolder;
}
export function installCaches(
  ctx: FoundationContext,
  behaviours: BehaviourFactory,
  lifetimes: Lifetimes,
): void {
  const { method } = ctx;
  ctx.hostClass(CACHE, "NSObject");
  const caches = new Map<number, CacheState>();
  const get = (self: number): CacheState => {
    const found = caches.get(self);
    if (found) return found;
    const delegate = { pointer: 0 };
    const cache = new ObjectCache(
      behaviours(pointerFunctionsState(PointerMemory.Strong)).equality,
      {
        retain: ctx.retain,
        release: ctx.release,
        evicting: async (value) => {
          if (delegate.pointer && lifetimes.isLive(delegate.pointer))
            await ctx.send(delegate.pointer, WILL_EVICT, [self, value], true);
        },
        discarded: async (value) => {
          const result = await ctx.send(value, IS_DISCARDED, [], true);
          return typeof result === "number" && (result & BOOL_MASK) !== 0;
        },
      },
    );
    const created: CacheState = {
      cache,
      delegate,
      name: 0,
      holder: {
        forget: (pointer) => {
          if (delegate.pointer === pointer) delegate.pointer = 0;
        },
      },
    };
    lifetimes.watch(created.holder);
    caches.set(self, created);
    return created;
  };
  method(CACHE, false, "init", (self) => {
    get(self);
    return self;
  });
  method(CACHE, false, "objectForKey:", (self, args) => get(self).cache.get(args(Argument.First)));
  for (const selector of ["setObject:forKey:", "setObject:forKey:cost:"])
    method(CACHE, false, selector, (self, args) => {
      if (!args(Argument.Second))
        throw new GuestRaise(
          ExceptionName.InvalidArgument,
          "Cannot cache an object under a nil key",
        );
      return args(Argument.First)
        ? get(self).cache.set(args(Argument.Second), args(Argument.First), args(Argument.Third))
        : get(self).cache.remove(args(Argument.Second));
    });
  method(CACHE, false, "removeObjectForKey:", (self, args) =>
    get(self).cache.remove(args(Argument.First)),
  );
  method(CACHE, false, "removeAllObjects", (self) => get(self).cache.clear());
  installProperties(ctx, get);
  method(CACHE, false, "dealloc", async (self) => {
    const found = caches.get(self);
    caches.delete(self);
    if (found) {
      lifetimes.unwatch(found.holder);
      await found.cache.clear();
      await ctx.release(found.name);
    }
    ctx.destroy(self);
  });
}
function installProperties(ctx: FoundationContext, get: (self: number) => CacheState): void {
  const { method } = ctx;
  for (const [getter, setter, field] of [
    ["countLimit", "setCountLimit:", "countLimit"],
    ["totalCostLimit", "setTotalCostLimit:", "costLimit"],
  ] as const) {
    method(CACHE, false, getter, (self) => get(self).cache[field]);
    method(CACHE, false, setter, (self, args) => {
      const state = get(self);
      state.cache[field] = args(Argument.First);
      return state.cache.trim();
    });
  }
  method(CACHE, false, "evictsObjectsWithDiscardedContent", (self) =>
    Number(get(self).cache.evictsDiscardedContent),
  );
  method(CACHE, false, "setEvictsObjectsWithDiscardedContent:", (self, args) => {
    get(self).cache.evictsDiscardedContent = Boolean(args(Argument.First));
  });
  method(CACHE, false, "delegate", (self) => get(self).delegate.pointer);
  method(CACHE, false, "setDelegate:", (self, args) => {
    get(self).delegate.pointer = args(Argument.First);
  });
  method(CACHE, false, "name", (self) => get(self).name);
  method(CACHE, false, "setName:", async (self, args) => {
    const state = get(self),
      old = state.name,
      copy = args(Argument.First) ? await ctx.send(args(Argument.First), "copy", []) : 0;
    state.name = typeof copy === "number" ? copy : 0;
    if (old) await ctx.release(old);
  });
}
