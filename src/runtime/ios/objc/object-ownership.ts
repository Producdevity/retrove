import type { ClassRegistry } from "./class-registry";
import { MINIMUM_INSTANCE_SIZE } from "./class-registry";
import type { GuestAccess } from "./guest-access";
import { MISSING_DESTINATION, withoutArguments } from "./guest-access";
import type { HostResult } from "./host";
import type { CoreGraphics } from "../../graphics/core-graphics/coregraphics";
import type { ObjcGuest, ObjcMethod, ThreadExitListener } from "./runtime-types";
import { returnsStructure } from "./runtime-types";
import { STACK_LEVELS } from "../runtime/stack-levels";
import { weakReferences, type WeakReferences } from "./weak-references";

const POOL_TOKEN_BYTES = 4;
const DEALLOC = "dealloc";
const Register = { Self: 0, Selector: 1 } as const;
export const MAIN_THREAD = 1;
/** A host-allocated object: its retain count and the guest buffers it frees with itself. */
export interface OwnedObject {
  count: number;
  buffers: number[];
  /** The autorelease pool an NSAutoreleasePool instance pushed. */
  token?: number;
}
interface AutoreleasePool {
  readonly token: number;
  readonly objects: number[];
}
export interface ObjectOwnership {
  readonly owned: Map<number, OwnedObject>;
  coreGraphics: CoreGraphics | undefined;
  readonly weak: WeakReferences;
  /** Runs when an object's memory is released, after its dealloc. */
  readonly onDestroy: (listener: (self: number) => void) => void;
  /** The guest thread making the current call. */
  readonly threadId: () => number;
  /** Runs when a guest thread ends, still on that thread. */
  readonly onThreadExit: (listener: ThreadExitListener) => void;
  readonly alloc: (classPointer: number, extraBytes?: number) => number;
  readonly retain: (self: number) => number;
  readonly destroy: (self: number) => void;
  readonly release: (self: number) => HostResult | Promise<HostResult>;
  readonly releaseFromHost: (self: number) => Promise<void>;
  /** `releaseFromHost` that makes a promise only when a dealloc runs guest code or waits. */
  readonly releaseNow: (self: number) => Promise<void> | undefined;
  readonly autorelease: (self: number) => number;
  readonly poolPush: (token?: number) => number;
  /** A kept token stays allocated for the caller's next push; nested pools above it are still freed. */
  readonly poolPop: (token: number, keep?: boolean) => Promise<void>;
  /** `poolPop` that makes a promise only when a release waits. */
  readonly poolDrain: (token: number, keep?: boolean) => Promise<void> | undefined;
  /** Empties every pool of a thread between two calls to the app; a promise only when there was one. */
  readonly poolsDrain: (thread: number) => Promise<void> | undefined;
}
/** Calls a host implementation the runtime invokes with the receiver only, such as dealloc. */
export function callWithReceiver(
  implementation: ObjcMethod,
  self: number,
): HostResult | Promise<HostResult> {
  if (returnsStructure(implementation))
    return implementation(self, withoutArguments, MISSING_DESTINATION);
  return implementation(self, withoutArguments);
}
export function objectOwnership(
  guest: ObjcGuest,
  memory: GuestAccess,
  registry: ClassRegistry,
): ObjectOwnership {
  const { cpu, heap, threads } = guest;
  const owned = new Map<number, OwnedObject>();
  const destroyListeners: ((self: number) => void)[] = [];
  const weak = weakReferences(memory, (self) => owned.get(self)?.count === 0);
  const threadId = () => threads?.funcs._pthread_self() ?? MAIN_THREAD;
  const releaseNow = hostRelease(guest, memory, registry, owned, weak, (self) =>
    ownership.release(self),
  );
  const pools = autoreleasePools(memory, heap, threadId, owned, releaseNow);
  const onThreadExit = (listener: ThreadExitListener) => threads?.onExit?.(listener);
  onThreadExit(pools.forget);
  const ownership: ObjectOwnership = {
    owned,
    coreGraphics: undefined,
    weak,
    onDestroy: (listener) => void destroyListeners.push(listener),
    threadId,
    onThreadExit,
    alloc(classPointer, extraBytes = 0) {
      const info = registry.classes.get(classPointer);
      if (!info || info.isMeta || !info.supported || info.size < MINIMUM_INSTANCE_SIZE)
        throw new Error("Unsupported class allocation");
      const self = memory.zero(info.size + extraBytes);
      memory.write(self, classPointer);
      owned.set(self, { count: 1, buffers: [] });
      return self;
    },
    retain(self) {
      const quartz = ownership.coreGraphics;
      if (quartz?.owns?.(self)) return quartz.retain(self);
      const object = owned.get(self);
      if (object) object.count++;
      return self;
    },
    destroy(self) {
      const object = owned.get(self);
      if (!object) return;
      weak.clear(self);
      for (const listener of destroyListeners) listener(self);
      for (const pointer of object.buffers) heap.free(pointer);
      owned.delete(self);
      heap.free(self);
    },
    release(self) {
      const quartz = ownership.coreGraphics;
      if (quartz?.owns?.(self)) return quartz.release(self);
      const object = owned.get(self);
      if (!object || --object.count > 0) return;
      weak.clear(self);
      const dealloc = registry.lookup(memory.read(self), DEALLOC);
      if (typeof dealloc === "number") {
        cpu.setReg(Register.Self, self);
        cpu.setReg(Register.Selector, registry.selector(DEALLOC));
        return { jump: dealloc };
      }
      if (!dealloc) throw new TypeError("dealloc is not a function");
      return callWithReceiver(dealloc, self);
    },
    async releaseFromHost(self) {
      await releaseNow(self);
    },
    releaseNow: (self) => releaseNow(self)?.then(() => undefined),
    ...pools,
  };
  return ownership;
}
type Release = (self: number) => Promise<unknown> | undefined;
/** What the outermost of nested releases does after its own dealloc. */
function releaseQueue(start: Release) {
  let later: number[] = [];
  /** Starts a release that `queue` kept; what it leaves for later joins the queue. */
  const startQueued = (self: number, queue: number[]): Promise<unknown> | undefined => {
    const others = later;
    later = queue;
    try {
      return start(self);
    } finally {
      later = others;
    }
  };
  /** Leaves what a failed dealloc kept from running to the next outermost release. */
  const giveBack = (queue: number[], next: number) => void later.push(...queue.slice(next));
  /** Each release starts after the one before ended: guest calls on a thread nest, they never overlap. */
  const finishAfter = async (first: Promise<unknown>, queue: number[], next: number) => {
    let at = next;
    try {
      await first;
      while (at < queue.length) await startQueued(queue[at++] ?? 0, queue);
    } catch (error) {
      giveBack(queue, at);
      throw error;
    }
  };
  const finishQueue = (queue: number[]): Promise<unknown> | undefined => {
    let at = 0;
    try {
      while (at < queue.length) {
        const pending = startQueued(queue[at++] ?? 0, queue);
        if (pending) return finishAfter(pending, queue, at);
      }
    } catch (error) {
      giveBack(queue, at);
      throw error;
    }
    return undefined;
  };
  return {
    add: (self: number) => void later.push(self),
    finish(pending: Promise<unknown> | undefined): Promise<unknown> | undefined {
      if (!later.length) return pending;
      // Others that release while this one waits have a queue of their own.
      const queue = later;
      later = [];
      return pending ? finishAfter(pending, queue, 0) : finishQueue(queue);
    },
  };
}
/**
 * Releases for the host; a promise only when a dealloc runs guest code or waits. Deep in other
 * releases, a dealloc in the host waits for the outermost of them, which runs it before it returns:
 * a promise would fail a synchronous call from the guest that empties a pool there.
 */
function hostRelease(
  { callGuest }: ObjcGuest,
  memory: GuestAccess,
  registry: ClassRegistry,
  owned: ReadonlyMap<number, OwnedObject>,
  weak: WeakReferences,
  release: ObjectOwnership["release"],
): (self: number) => Promise<unknown> | undefined {
  let levels = 0;
  /** The guest's dealloc, when this release is the last and the guest has one. */
  const guestDealloc = (self: number, object: OwnedObject | undefined): number | undefined => {
    if (object?.count !== 1) return undefined;
    const implementation = registry.lookup(memory.read(self), DEALLOC);
    return typeof implementation === "number" ? implementation : undefined;
  };
  const start = (self: number): Promise<unknown> | undefined => {
    const object = owned.get(self),
      implementation = guestDealloc(self, object);
    levels++;
    try {
      if (object && implementation !== undefined) {
        object.count = 0;
        weak.clear(self);
        return callGuest(implementation, [self, registry.selector(DEALLOC)]);
      }
      const released: unknown = release(self);
      return released instanceof Promise ? released : undefined;
    } finally {
      levels--;
    }
  };
  const queue = releaseQueue(start);
  const releaseNow = (self: number): Promise<unknown> | undefined => {
    if (levels < STACK_LEVELS) {
      const pending = start(self);
      return levels ? pending : queue.finish(pending);
    }
    const object = owned.get(self);
    // Its caller waits for this promise, and the outermost release for the caller.
    if (guestDealloc(self, object) !== undefined)
      return Promise.resolve().then(() => releaseNow(self));
    if (object && object.count > 1) return start(self);
    queue.add(self);
    return undefined;
  };
  return releaseNow;
}
interface AutoreleasePools extends Pick<
  ObjectOwnership,
  "autorelease" | "poolPush" | "poolPop" | "poolDrain" | "poolsDrain"
> {
  /** Empties what a thread leaves behind when it ends. */
  readonly forget: (thread: number) => Promise<void>;
}
/** Per-thread autorelease pool stacks; a pool's token is the guest word objc returns for it. */
function autoreleasePools(
  memory: GuestAccess,
  heap: ObjcGuest["heap"],
  threadId: () => number,
  owned: ReadonlyMap<number, OwnedObject>,
  releaseNow: (self: number) => Promise<unknown> | undefined,
): AutoreleasePools {
  const poolStacks = new Map<number, AutoreleasePool[]>();
  function poolStack(): AutoreleasePool[] {
    const id = threadId();
    let pools = poolStacks.get(id);
    if (!pools) poolStacks.set(id, (pools = []));
    return pools;
  }
  /** Empties a pool, newest object first; resumes asynchronously from the first release that waits. */
  function empty(objects: number[]): Promise<void> | undefined {
    for (let self = objects.pop(); self !== undefined; self = objects.pop()) {
      const pending = releaseNow(self);
      if (pending) return pending.then(() => empty(objects));
    }
    return undefined;
  }
  function popTo(
    pools: AutoreleasePool[],
    index: number,
    kept: number | undefined,
  ): Promise<void> | undefined {
    while (pools.length > index) {
      const pool = pools.pop();
      if (!pool) break;
      const pending = empty(pool.objects);
      if (pending)
        return pending.then(() => {
          if (pool.token !== kept) heap.free(pool.token);
          return popTo(pools, index, kept);
        });
      if (pool.token !== kept) heap.free(pool.token);
    }
    return undefined;
  }
  /** What the last releases autorelease goes as well. */
  async function drainAll(pools: AutoreleasePool[]): Promise<void> {
    while (pools.length) await popTo(pools, 0, undefined);
  }
  function poolDrain(token: number, keep = false): Promise<void> | undefined {
    const pools = poolStack();
    let index = pools.length - 1;
    while (index >= 0 && pools[index]?.token !== token) index--;
    if (index < 0) throw new Error("Invalid Objective-C autorelease pool");
    return popTo(pools, index, keep ? token : undefined);
  }
  return {
    autorelease: (self) => {
      if (!owned.has(self)) return self;
      const pools = poolStack();
      // Without a pool objects last as long as the thread.
      if (!pools.length) pools.push({ token: 0, objects: [] });
      pools.at(-1)?.objects.push(self);
      return self;
    },
    poolPush: (token = memory.zero(POOL_TOKEN_BYTES)) => {
      poolStack().push({ token, objects: [] });
      return token;
    },
    async forget(thread) {
      await drainAll(poolStacks.get(thread) ?? []);
      poolStacks.delete(thread);
    },
    poolsDrain(thread) {
      const pools = poolStacks.get(thread);
      return pools?.length ? drainAll(pools) : undefined;
    },
    poolDrain,
    poolPop: async (token, keep) => {
      await poolDrain(token, keep);
    },
  };
}
