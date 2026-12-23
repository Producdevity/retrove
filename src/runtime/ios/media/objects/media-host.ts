import { classPointer } from "../../foundation/core-foundation/types";
import type { CoreFoundationHost, Pair } from "../../foundation/core-foundation/types";

const WIDE_BITS = 64;

/** What the CoreMedia and CoreVideo functions need from the runtime. */
export interface MediaHost extends CoreFoundationHost {
  /** The pairs of any CFDictionary, whichever framework created it. */
  readonly pairs: (dictionary: number) => readonly Pair[];
  /** The allocator that a null argument stands for right now. */
  readonly defaultAllocator: () => number;
  /** Zero when the allocator refuses. */
  readonly allocate: (allocator: number, bytes: number) => Promise<number>;
  readonly deallocate: (allocator: number, address: number) => Promise<void>;
  /** A new allocator from the words of a CFAllocatorContext. */
  readonly createAllocator: (context: readonly number[]) => number;
}

/** Posts a notification of `object` to the local center. */
export async function post(
  host: MediaHost,
  name: string,
  object: number,
  information?: unknown,
): Promise<void> {
  const center = await host.send(classPointer(host, "NSNotificationCenter"), "defaultCenter");
  await host.send(Number(center), "postNotificationName:object:userInfo:", [
    host.autorelease(host.makeString(name)),
    object,
    information === undefined ? 0 : host.foundation.property(information),
  ]);
}

/** The values of a dictionary whose keys are strings, by key text. */
export function textEntries(host: MediaHost, dictionary: number): Map<string, number> {
  const entries = new Map<string, number>();
  if (!dictionary || !host.isKind(dictionary, "NSDictionary")) return entries;
  for (const [key, value] of host.pairs(dictionary))
    if (host.isKind(key, "NSString")) entries.set(host.text(key), value);
  return entries;
}

/** The number an NSNumber holds; undefined for a missing value or another object. */
export function numberIn(
  host: MediaHost,
  pointer: number | undefined,
): number | bigint | undefined {
  if (!pointer || !host.isKind(pointer, "NSNumber")) return undefined;
  const value = host.foundation.unbox(pointer);
  return typeof value === "number" || typeof value === "bigint"
    ? value
    : typeof value === "boolean"
      ? Number(value)
      : undefined;
}

/** The 64-bit integer in an NSNumber, which `numberIn` would round to a double. */
export async function wideNumber(
  host: MediaHost,
  pointer: number | undefined,
): Promise<bigint | undefined> {
  if (!pointer || !host.isKind(pointer, "NSNumber")) return undefined;
  const value = await host.send(pointer, "longLongValue");
  return typeof value === "bigint" || typeof value === "number"
    ? BigInt.asIntN(WIDE_BITS, BigInt(value))
    : undefined;
}

/** An object for a property-list value that the caller owns, as Create and Copy functions return. */
export const ownedProperty = (host: MediaHost, value: unknown): number =>
  host.retain(host.foundation.property(value));

/** Stores a word where the caller asked for one. */
export function store(host: MediaHost, address: number, value: number): void {
  if (address) host.write(address, value);
}
/** Writes consecutive floats, as a CGSize, a CGRect or a texture coordinate holds them. */
export const writeFloats = (host: MediaHost, address: number, values: readonly number[]): void =>
  host.cpu.write(address, new Uint8Array(Float32Array.from(values).buffer));

/** An empty mutable dictionary that the caller owns. */
export async function newDictionary(host: MediaHost): Promise<number> {
  const memory = Number(await host.send(classPointer(host, "NSMutableDictionary"), "alloc"));
  return Number(await host.send(memory, "init"));
}
