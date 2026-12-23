import type { Behaviour, Collections } from "./collections";
import type { CoreFoundationHost, Pair } from "./types";

/** The elements of a CFArray or CFSet, whether Foundation or the runtime holds them. */
export interface ListStore {
  readonly list: number[];
  readonly behaviour: Behaviour;
}
export type StoreMode = "add" | "replace" | "set";
/** A CFDictionary, whether Foundation or the runtime holds it. */
export interface DictionaryStore {
  readonly keyBehaviour: Behaviour;
  readonly valueBehaviour: Behaviour;
  pairs(): Pair[];
  lookup(key: number): Promise<Pair | undefined>;
  store(key: number, value: number, mode: StoreMode): Promise<void>;
  remove(key: number): Promise<void>;
  clear(): Promise<void>;
}

export function listStore(
  host: CoreFoundationHost,
  collections: Collections,
  pointer: number,
): ListStore {
  const state = collections.listState(pointer);
  return state
    ? { list: state.list, behaviour: collections.behaviour(state.keys) }
    : { list: host.items(pointer), behaviour: collections.foundation() };
}

export async function indexOfValue(
  { list, behaviour }: ListStore,
  value: number,
  start = 0,
  end = list.length,
): Promise<number> {
  for (let i = start; i < end; i++) {
    const item = list[i];
    if (item !== undefined && (await behaviour.equal(item, value))) return i;
  }
  return -1;
}

function foundationDictionary(
  host: CoreFoundationHost,
  collections: Collections,
  pointer: number,
): DictionaryStore {
  const behaviour = collections.foundation();
  const { foundation } = host;
  return {
    keyBehaviour: behaviour,
    valueBehaviour: behaviour,
    pairs: () => foundation.entries(pointer),
    lookup: async (key) => {
      const value = foundation.get(pointer, key);
      return value ? [key, value] : undefined;
    },
    store: async (key, value, mode) => {
      const present = Boolean(foundation.get(pointer, key));
      if ((mode === "add" && present) || (mode === "replace" && !present)) return;
      await foundation.associated(pointer, key, value);
    },
    remove: (key) => foundation.associated(pointer, key, 0),
    clear: async () => {
      for (const [key] of foundation.entries(pointer)) await foundation.associated(pointer, key, 0);
    },
  };
}

export function dictionaryStore(
  host: CoreFoundationHost,
  collections: Collections,
  pointer: number,
): DictionaryStore {
  const state = collections.dictionaryState(pointer);
  if (!state) return foundationDictionary(host, collections, pointer);
  const keyBehaviour = collections.behaviour(state.keys),
    valueBehaviour = collections.behaviour(state.values);
  const find = async (key: number): Promise<number> => {
    for (const [i, entry] of state.list.entries())
      if (await keyBehaviour.equal(entry[0], key)) return i;
    return -1;
  };
  return {
    keyBehaviour,
    valueBehaviour,
    pairs: () => state.list.map(([key, value]): Pair => [key, value]),
    lookup: async (key) => state.list[await find(key)],
    store: async (key, value, mode) => {
      const index = await find(key),
        entry = state.list[index];
      if (!entry) {
        if (mode !== "replace")
          state.list.push([await keyBehaviour.retain(key), await valueBehaviour.retain(value)]);
        return;
      }
      if (mode === "add") return;
      let unused = await valueBehaviour.retain(value);
      if (state.list.includes(entry)) [entry[1], unused] = [unused, entry[1]];
      await valueBehaviour.release(unused);
    },
    remove: async (key) => {
      const index = await find(key),
        entry = state.list[index];
      if (!entry) return;
      state.list.splice(index, 1);
      await keyBehaviour.release(entry[0]);
      await valueBehaviour.release(entry[1]);
    },
    clear: async () => {
      for (const [key, value] of state.list.splice(0)) {
        await keyBehaviour.release(key);
        await valueBehaviour.release(value);
      }
    },
  };
}
