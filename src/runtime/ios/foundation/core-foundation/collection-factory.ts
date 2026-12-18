import { allocatorDenied } from "./allocator";
import type { Collections } from "./collections";
import { CallbackTable, type DataSymbols } from "./data-symbols";
import { dictionaryStore, indexOfValue, listStore } from "./stores";
import { classPointer, type CoreFoundationHost } from "./types";

const WORD = Uint32Array.BYTES_PER_ELEMENT;
const FOUNDATION_DICTIONARY = "NSDictionary";
const FOUNDATION_MUTABLE_DICTIONARY = "NSMutableDictionary";
const FOUNDATION_SET = "NSSet";
const FOUNDATION_MUTABLE_SET = "NSMutableSet";
export const CollectionClass = {
  Array: "CFArray",
  MutableArray: "CFMutableArray",
  Dictionary: "CFDictionary",
  MutableDictionary: "CFMutableDictionary",
  Set: "CFSet",
  MutableSet: "CFMutableSet",
} as const;

/** Reads `count` pointers from a guest array. */
export function readWords(host: CoreFoundationHost, address: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => host.read(address + i * WORD));
}

/**
 * Builds CFArray, CFSet and CFDictionary objects. Collections created with the kCFType callbacks
 * are Foundation collections, so they work with every NSArray, NSSet and NSDictionary method;
 * collections with other callbacks keep raw pointers and call the guest's callbacks.
 */
export class CollectionFactory {
  constructor(
    private readonly host: CoreFoundationHost,
    readonly collections: Collections,
    private readonly symbols: DataSymbols,
  ) {}

  private is(callbacks: number, ...names: string[]): boolean {
    return names.some((name) => this.symbols.isTable(callbacks, name));
  }
  denied(allocator: number): boolean {
    return allocatorDenied(this.host, allocator);
  }

  array(callbacks: number, values: readonly number[], mutable: boolean): number | Promise<number> {
    if (this.is(callbacks, CallbackTable.Array)) return this.host.array([...values], mutable);
    const pointer = this.collections.register(
      mutable ? CollectionClass.MutableArray : CollectionClass.Array,
      { kind: "array", keys: this.collections.capture(callbacks), values: [] },
    );
    return values.length ? this.fill(pointer, values) : pointer;
  }
  set(callbacks: number, values: readonly number[], mutable: boolean): number | Promise<number> {
    const pointer = this.is(callbacks, CallbackTable.Set)
      ? this.host.alloc(classPointer(this.host, mutable ? FOUNDATION_MUTABLE_SET : FOUNDATION_SET))
      : this.collections.register(mutable ? CollectionClass.MutableSet : CollectionClass.Set, {
          kind: "set",
          keys: this.collections.capture(callbacks),
          values: [],
        });
    return values.length ? this.fillSet(pointer, values) : pointer;
  }
  dictionary(
    keyCallbacks: number,
    valueCallbacks: number,
    pairs: readonly (readonly [number, number])[],
    mutable: boolean,
  ): number | Promise<number> {
    const standard =
      this.is(keyCallbacks, CallbackTable.DictionaryKey, CallbackTable.CopyDictionaryKey) &&
      this.is(valueCallbacks, CallbackTable.DictionaryValue);
    const pointer = standard
      ? this.host.alloc(
          classPointer(this.host, mutable ? FOUNDATION_MUTABLE_DICTIONARY : FOUNDATION_DICTIONARY),
        )
      : this.collections.register(
          mutable ? CollectionClass.MutableDictionary : CollectionClass.Dictionary,
          {
            kind: "dictionary",
            keys: this.collections.capture(keyCallbacks),
            values: this.collections.capture(valueCallbacks),
          },
        );
    return pairs.length ? this.fillPairs(pointer, pairs) : pointer;
  }
  private async fillSet(pointer: number, values: readonly number[]): Promise<number> {
    const store = listStore(this.host, this.collections, pointer);
    for (const value of values)
      if ((await indexOfValue(store, value)) < 0)
        store.list.push(await store.behaviour.retain(value));
    return pointer;
  }
  private async fillPairs(
    pointer: number,
    pairs: readonly (readonly [number, number])[],
  ): Promise<number> {
    const store = dictionaryStore(this.host, this.collections, pointer);
    for (const [key, value] of pairs) await store.store(key, value, "set");
    return pointer;
  }

  copyArray(pointer: number, mutable: boolean): number | Promise<number> {
    const state = this.collections.listState(pointer);
    const standard = this.symbols.resolve(CallbackTable.Array) ?? 0;
    const items = [...this.collections.array(pointer)];
    if (!state) return this.array(standard, items, mutable);
    const pointerCopy = this.collections.register(
      mutable ? CollectionClass.MutableArray : CollectionClass.Array,
      { kind: "array", keys: [...state.keys], values: [] },
    );
    return this.fill(pointerCopy, items);
  }
  copySet(pointer: number, mutable: boolean): number | Promise<number> {
    const state = this.collections.listState(pointer);
    const items = [...this.collections.array(pointer)];
    if (!state) return this.set(this.symbols.resolve(CallbackTable.Set) ?? 0, items, mutable);
    const copy = this.collections.register(
      mutable ? CollectionClass.MutableSet : CollectionClass.Set,
      { kind: "set", keys: [...state.keys], values: [] },
    );
    return this.fill(copy, items);
  }
  copyDictionary(pointer: number, mutable: boolean): number | Promise<number> {
    const state = this.collections.dictionaryState(pointer);
    const pairs = dictionaryStore(this.host, this.collections, pointer).pairs();
    if (!state)
      return this.dictionary(
        this.symbols.resolve(CallbackTable.DictionaryKey) ?? 0,
        this.symbols.resolve(CallbackTable.DictionaryValue) ?? 0,
        pairs,
        mutable,
      );
    const copy = this.collections.register(
      mutable ? CollectionClass.MutableDictionary : CollectionClass.Dictionary,
      { kind: "dictionary", keys: [...state.keys], values: [...state.values] },
    );
    return this.fillPairs(copy, pairs);
  }
  private async fill(pointer: number, items: readonly number[]): Promise<number> {
    const store = listStore(this.host, this.collections, pointer);
    for (const item of items) store.list.push(await store.behaviour.retain(item));
    return pointer;
  }
}
