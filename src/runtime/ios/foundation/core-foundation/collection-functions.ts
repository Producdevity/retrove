import { arrayFunctions } from "./array-functions";
import { CollectionClass, CollectionFactory } from "./collection-factory";
import { at, type Collections } from "./collections";
import { dictionaryFunctions } from "./dictionary-functions";
import { setFunctions } from "./set-functions";
import { dictionaryStore, indexOfValue, listStore } from "./stores";
import type { DataSymbols } from "./data-symbols";
import type { CoreFoundationFunction, CoreFoundationHost } from "./types";

const PARENTS: Readonly<Record<string, string>> = {
  [CollectionClass.Array]: "NSArray",
  [CollectionClass.MutableArray]: "NSMutableArray",
  [CollectionClass.Dictionary]: "NSDictionary",
  [CollectionClass.MutableDictionary]: "NSMutableDictionary",
  [CollectionClass.Set]: "NSSet",
  [CollectionClass.MutableSet]: "NSMutableSet",
};

/** The Objective-C face of collections that hold raw pointers or guest callbacks. */
function installCollectionClasses(host: CoreFoundationHost, collections: Collections): void {
  for (const [name, parent] of Object.entries(PARENTS)) {
    host.hostClass(name, parent);
    host.method(name, false, "count", (self) => collections.count(self));
    host.method(name, false, "dealloc", (self) => collections.dealloc(self));
  }
  const mutable = (name: string) => [name, CollectionClass.MutableArray].includes(name);
  for (const name of [CollectionClass.Array, CollectionClass.MutableArray]) {
    host.method(name, false, "objectAtIndex:", (self, a) => at(collections.array(self), a(0)));
    if (!mutable(name)) continue;
    host.method(name, false, "addObject:", async (self, a) => {
      const store = listStore(host, collections, self);
      store.list.push(await store.behaviour.retain(a(0)));
    });
    host.method(name, false, "removeObjectAtIndex:", async (self, a) => {
      const store = listStore(host, collections, self);
      at(store.list, a(0));
      const [old] = store.list.splice(a(0), 1);
      if (old !== undefined) await store.behaviour.release(old);
    });
  }
  for (const name of [CollectionClass.Set, CollectionClass.MutableSet])
    host.method(name, false, "containsObject:", async (self, a) =>
      Number((await indexOfValue(listStore(host, collections, self), a(0))) >= 0),
    );
  for (const name of [CollectionClass.Dictionary, CollectionClass.MutableDictionary]) {
    host.method(name, false, "objectForKey:", async (self, a) => {
      const entry = await dictionaryStore(host, collections, self).lookup(a(0));
      return entry?.[1] ?? 0;
    });
  }
  host.method(CollectionClass.MutableDictionary, false, "setObject:forKey:", (self, a) =>
    dictionaryStore(host, collections, self).store(a(1), a(0), "set"),
  );
  host.method(CollectionClass.MutableDictionary, false, "removeObjectForKey:", (self, a) =>
    dictionaryStore(host, collections, self).remove(a(0)),
  );
}

export function collectionFunctions(
  host: CoreFoundationHost,
  collections: Collections,
  symbols: DataSymbols,
): Record<string, CoreFoundationFunction> {
  const factory = new CollectionFactory(host, collections, symbols);
  installCollectionClasses(host, collections);
  return {
    ...arrayFunctions(host, factory),
    ...dictionaryFunctions(host, factory),
    ...setFunctions(host, factory),
  };
}
