import { WORD_BYTES } from "../../abi/scalars";
import {
  Argument,
  classPointer,
  type CoreFoundationFunction,
  type CoreFoundationHost,
} from "./types";

const ALLOCATOR = "CFAllocator";
const NULL_ALLOCATOR = "CFAllocatorNull";
const CUSTOM_ALLOCATOR = "CFCustomAllocator";
const SYSTEM_DEFAULT = "_kCFAllocatorSystemDefault";
const MALLOC = "_kCFAllocatorMalloc";
const MALLOC_ZONE = "_kCFAllocatorMallocZone";
const NULL_SYMBOL = "_kCFAllocatorNull";
const USE_CONTEXT = "_kCFAllocatorUseContext";
const MAX_SIZE = 0x7fffffff;
/** Offsets of the CFAllocatorContext callbacks that follow its version and info words. */
export const Context = {
  Version: 0,
  Info: 1,
  Retain: 2,
  Release: 3,
  Description: 4,
  Allocate: 5,
  Reallocate: 6,
  Deallocate: 7,
  PreferredSize: 8,
} as const;
export const CONTEXT_WORDS = 9;
const CONTEXT_SIZE = CONTEXT_WORDS * WORD_BYTES;

/** Whether an allocator argument is kCFAllocatorNull, which can never allocate an object. */
export function allocatorDenied(
  host: Pick<CoreFoundationHost, "isKind">,
  pointer: number,
): boolean {
  return pointer !== 0 && host.isKind(pointer, NULL_ALLOCATOR);
}

/** The kCFAllocator* constants: each symbol holds a pointer to an allocator object, created on first use. */
function allocatorSymbols(host: CoreFoundationHost): (name: string) => number | null {
  const slots = new Map<string, number>();
  return (name) => {
    if (![SYSTEM_DEFAULT, MALLOC, MALLOC_ZONE, NULL_SYMBOL, USE_CONTEXT].includes(name))
      return null;
    let slot = slots.get(name);
    if (slot === undefined) {
      slot = host.zero(WORD_BYTES);
      host.write(
        slot,
        host.alloc(classPointer(host, name === NULL_SYMBOL ? NULL_ALLOCATOR : ALLOCATOR)),
      );
      slots.set(name, slot);
    }
    return slot;
  };
}

type Contexts = Map<number, number[]>;
const isNull = (host: CoreFoundationHost, allocator: number): boolean =>
  allocator !== 0 && host.isKind(allocator, NULL_ALLOCATOR);

/** Allocation through an allocator: its guest callbacks when it has a context, the guest heap otherwise. */
function operations(host: CoreFoundationHost, contexts: Contexts) {
  const callback = (allocator: number, slot: number) => contexts.get(allocator)?.[slot] ?? 0;
  const info = (allocator: number): number => callback(allocator, Context.Info);
  const reserve = async (allocator: number, size: number, hint: number): Promise<number> => {
    if (isNull(host, allocator)) return 0;
    const allocate = callback(allocator, Context.Allocate);
    return allocate
      ? host.callGuest(allocate, [size, hint, info(allocator)])
      : host.heap.alloc(size);
  };
  const release = async (allocator: number, pointer: number): Promise<void> => {
    if (!pointer || isNull(host, allocator)) return;
    const custom = callback(allocator, Context.Deallocate);
    if (custom) await host.callGuest(custom, [pointer, info(allocator)]);
    else if (!contexts.has(allocator)) host.heap.free(pointer);
  };
  const resize = async (
    allocator: number,
    pointer: number,
    size: number,
    hint: number,
  ): Promise<number> => {
    if (isNull(host, allocator)) return 0;
    if (!pointer) return size > 0 ? reserve(allocator, size, hint) : 0;
    if (!size) {
      await release(allocator, pointer);
      return 0;
    }
    const custom = callback(allocator, Context.Reallocate);
    if (custom) return host.callGuest(custom, [pointer, size, hint, info(allocator)]);
    const old = host.heap.size(pointer);
    const next = await reserve(allocator, size, hint);
    if (!next) return 0;
    if (old !== undefined) host.cpu.write(next, host.cpu.read(pointer, Math.min(old, size)));
    await release(allocator, pointer);
    return next;
  };
  return { callback, info, reserve, release, resize };
}

/** CFAllocator objects: the system allocators over the guest heap and caller-supplied contexts. */
export function installAllocators(host: CoreFoundationHost): {
  readonly functions: Record<string, CoreFoundationFunction>;
  readonly data: (name: string) => number | null;
  /** Hands a block back to the allocator that produced it, as CFAllocatorDeallocate does. */
  readonly release: (allocator: number, pointer: number) => Promise<void>;
  /** A block from an allocator, zero when it refuses. */
  readonly reserve: (allocator: number, size: number) => Promise<number>;
  readonly current: () => number;
  /** A new allocator from the words of a CFAllocatorContext. */
  readonly create: (context: readonly number[]) => number;
} {
  host.hostClass(ALLOCATOR, "NSObject", CONTEXT_SIZE + WORD_BYTES);
  host.hostClass(NULL_ALLOCATOR, ALLOCATOR);
  host.hostClass(CUSTOM_ALLOCATOR, ALLOCATOR, CONTEXT_SIZE + WORD_BYTES);
  const contexts: Contexts = new Map();
  const { callback, info, reserve, release, resize } = operations(host, contexts);
  /** The default allocator of each thread that chose one. */
  const defaults = new Map<number, number>(),
    current = (): number => defaults.get(host.threadId()) ?? 0;
  host.onThreadExit((thread) => void defaults.delete(thread));
  const symbols = allocatorSymbols(host);
  const create = (context: readonly number[]): number => {
    const allocator = host.alloc(classPointer(host, CUSTOM_ALLOCATOR));
    contexts.set(allocator, [...context]);
    return allocator;
  };
  const functions: Record<string, CoreFoundationFunction> = {
    _CFAllocatorGetDefault: current,
    _CFAllocatorSetDefault: (a) => {
      if (a(0)) defaults.set(host.threadId(), a(0));
      else defaults.delete(host.threadId());
    },
    _CFGetAllocator: () => host.read(symbols(SYSTEM_DEFAULT) ?? 0),
    _CFAllocatorAllocate: (a) =>
      a(Argument.Second) > MAX_SIZE
        ? 0
        : reserve(a(0) || current(), a(Argument.Second), a(Argument.Third)),
    _CFAllocatorReallocate: (a) =>
      resize(a(0) || current(), a(Argument.Second), a(Argument.Third), a(Argument.Fourth)),
    _CFAllocatorDeallocate: (a) => release(a(0) || current(), a(Argument.Second)),
    _CFAllocatorGetPreferredSizeForSize: (a) => {
      const custom = callback(a(0), Context.PreferredSize);
      return custom ? host.callGuest(custom, [a(1), a(Argument.Third), info(a(0))]) : a(1);
    },
    _CFAllocatorCreate: (a) => {
      const context = a(Argument.Second);
      if (!context) return 0;
      return create(
        Array.from({ length: CONTEXT_WORDS }, (_, i) => host.read(context + i * WORD_BYTES)),
      );
    },
    _CFAllocatorGetContext: (a) => {
      const words = contexts.get(a(0)) ?? [];
      for (let i = 0; i < CONTEXT_WORDS; i++)
        host.write(a(Argument.Second) + i * WORD_BYTES, words[i] ?? 0);
    },
  };
  host.method(CUSTOM_ALLOCATOR, false, "dealloc", async (self) => {
    contexts.delete(self);
    host.destroy(self);
  });
  return {
    functions,
    data: symbols,
    release,
    reserve: (allocator, size) => reserve(allocator, size, 0),
    current,
    create,
  };
}
