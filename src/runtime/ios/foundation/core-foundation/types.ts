import type { Eventually } from "../../libc/files/eventually";
import type { SymbolScope } from "../../libc/dl-imports";
import type { GlInvoke } from "../../../graphics/host-calls";
import type { GuestMemory } from "../../../memory/guest-memory";
import type { LinkedText } from "../../objc/string-objects";
import type { MediaParts } from "../../media/media-functions";
import type { SourceTimers } from "../../threads/source-timers";
import type { FoundationHost, GuestArguments, HostResult } from "../../objc/host";

export type Pair = [key: number, value: number];
export const Argument = { First: 0, Second: 1, Third: 2, Fourth: 3, Fifth: 4, Sixth: 5 } as const;
/** Indices into the callbacks captured from CFArrayCallBacks and CFDictionary*CallBacks. */
export const CallbackSlot = { Retain: 0, Release: 1, Description: 2, Equal: 3 } as const;

export interface FoundationBridge {
  readonly described: (pointer: number) => Eventually<string>;
  readonly number: (value: number | boolean) => number;
  readonly unbox: (pointer: number) => unknown;
  /** The property list an object holds; throws when it holds anything else. */
  readonly plist: (pointer: number) => unknown;
  /** An autoreleased object for a property-list value. */
  readonly property: (value: unknown, mutability?: number) => number;
  readonly get: (pointer: number, key: number) => number;
  readonly associated: (pointer: number, key: number, value: number) => Promise<void>;
  /** The key and value pointers of a Foundation dictionary. */
  readonly entries: (pointer: number) => Pair[];
  /** Expands a printf-style template with the words the `word` reader supplies. */
  readonly formatted: (template: number, word: (index: number) => number) => Eventually<string>;
  /** The shared instance of a Foundation singleton class such as NSNull. */
  readonly singleton: (className: string) => number;
}
export interface CoreFoundationHeap {
  readonly alloc: (bytes: number) => number;
  readonly free: (address: number) => void;
  /** The size of a live block, or undefined for an address the heap did not hand out. */
  readonly size: (address: number) => number | undefined;
}
export type CoreFoundationFunction = (a: GuestArguments) => HostResult | Promise<HostResult>;
export interface CoreFoundationHost {
  readonly cpu: GuestMemory;
  readonly hostClass: FoundationHost["hostClass"];
  readonly method: FoundationHost["method"];
  readonly alloc: (classPointer: number) => number;
  readonly destroy: (pointer: number) => void;
  readonly retain: (pointer: number) => number;
  readonly release: (pointer: number) => Promise<void>;
  readonly autorelease: (pointer: number) => number;
  readonly text: (pointer: number) => string;
  readonly warn: (message: string) => void;
  /** The NUL-terminated UTF-8 text, owned by the string. */
  readonly utf8: (pointer: number) => number;
  readonly write: (address: number, value: number) => void;
  readonly read: (address: number) => number;
  readonly zero: (bytes: number) => number;
  readonly names: ReadonlyMap<string, number>;
  readonly send: (self: number, selector: string, args?: number[]) => Promise<HostResult>;
  readonly callGuest: (target: number, args: number[]) => Promise<number>;
  readonly hostGate: (info: { name: string }, handler: (a: GuestArguments) => unknown) => number;
  readonly makeString: (value: string, target?: number) => number;
  readonly makeUTF16: (bytes: Uint8Array, target?: number) => number;
  readonly linkedText: LinkedText;
  readonly foundation: FoundationBridge;
  readonly items: (pointer: number) => number[];
  readonly getRunLoop: () => number;
  readonly threadId: () => number;
  readonly onThreadExit: (listener: (thread: number) => void) => void;
  /** Copies and releases the blocks a callback-taking CF function keeps. */
  readonly blocks: () => {
    copy(block: number): Promise<number>;
    release(block: number): Promise<void>;
  };
  /** The address dlsym finds for a symbol, or 0; `name` has its leading underscore. */
  readonly symbol: (name: string, scope: SymbolScope) => Promise<number>;
  /** Keeps a dispatch queue alive for the caller of a Copy function. */
  readonly retainQueue: (queue: number) => void;
  /** The timer sources of libdispatch. */
  readonly sourceTimers: () => SourceTimers | undefined;
  readonly heap: CoreFoundationHeap;
  readonly isKind: (pointer: number, className: string) => boolean;
  /** A retained NSArray or NSMutableArray holding retained copies of the items. */
  readonly array: (items: number[], mutable?: boolean) => number;
  readonly retainCount: (pointer: number) => number | undefined;
  /** The CFTypeID of a Quartz object, undefined for any other pointer. */
  readonly quartzTypeId: (pointer: number) => number | undefined;
  /** The OpenGL ES functions, for textures over pixel buffers. */
  readonly graphics: GlInvoke;
  readonly equal?: (left: number, right: number) => unknown;
  readonly hash?: (value: number) => unknown;
}
export interface CoreFoundation {
  /** What the functions are built on, for the parts that are loaded later. */
  readonly host: CoreFoundationHost;
  /** The CoreMedia and CoreVideo objects behind the functions. */
  readonly media: MediaParts;
  readonly funcs: Record<string, CoreFoundationFunction>;
  resolveData(name: string): number | null;
  dictionaryEntries(pointer: number): Pair[] | undefined;
}

export function classPointer(host: Pick<CoreFoundationHost, "names">, name: string): number {
  const pointer = host.names.get(name);
  if (pointer === undefined) throw new Error(`Unknown host class ${name}`);
  return pointer;
}
