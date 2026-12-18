import { readWords, type CollectionFactory } from "./collection-factory";
import { dictionaryStore, type DictionaryStore, type StoreMode } from "./stores";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const WORD = Uint32Array.BYTES_PER_ELEMENT;

export function dictionaryFunctions(
  host: CoreFoundationHost,
  factory: CollectionFactory,
): Record<string, CoreFoundationFunction> {
  const store = (pointer: number): DictionaryStore =>
    dictionaryStore(host, factory.collections, pointer);
  const guarded =
    (create: CoreFoundationFunction): CoreFoundationFunction =>
    (a) =>
      factory.denied(a(0)) ? 0 : create(a);
  const writer =
    (mode: StoreMode): CoreFoundationFunction =>
    (a) =>
      store(a(0)).store(a(1), a(Argument.Third), mode);
  const countOfValue = async (a: (index: number) => number): Promise<number> => {
    const target = store(a(0));
    let total = 0;
    for (const [, value] of target.pairs())
      if (await target.valueBehaviour.equal(value, a(1))) total++;
    return total;
  };
  const create: CoreFoundationFunction = (a) => {
    const [keys, values] = [
      readWords(host, a(1), a(Argument.Fourth)),
      readWords(host, a(Argument.Third), a(Argument.Fourth)),
    ];
    return factory.dictionary(
      a(Argument.Fifth),
      a(Argument.Sixth),
      keys.map((key, i) => [key, values[i] ?? 0] as const),
      false,
    );
  };
  return {
    _CFDictionaryCreate: guarded(create),
    _CFDictionaryCreateMutable: guarded((a) =>
      factory.dictionary(a(Argument.Third), a(Argument.Fourth), [], true),
    ),
    _CFDictionaryCreateCopy: guarded((a) => factory.copyDictionary(a(1), false)),
    _CFDictionaryCreateMutableCopy: guarded((a) => factory.copyDictionary(a(Argument.Third), true)),
    _CFDictionaryGetCount: (a) => store(a(0)).pairs().length,
    _CFDictionaryGetCountOfKey: async (a) => Number(Boolean(await store(a(0)).lookup(a(1)))),
    _CFDictionaryContainsKey: async (a) => Number(Boolean(await store(a(0)).lookup(a(1)))),
    _CFDictionaryGetCountOfValue: countOfValue,
    _CFDictionaryContainsValue: async (a) => Number((await countOfValue(a)) > 0),
    _CFDictionaryGetValue: async (a) => (await store(a(0)).lookup(a(1)))?.[1] ?? 0,
    _CFDictionaryGetValueIfPresent: async (a) => {
      const entry = await store(a(0)).lookup(a(1));
      if (entry && a(Argument.Third)) host.write(a(Argument.Third), entry[1]);
      return Number(Boolean(entry));
    },
    _CFDictionaryGetKeysAndValues: (a) => {
      store(a(0))
        .pairs()
        .forEach(([key, value], i) => {
          if (a(1)) host.write(a(1) + i * WORD, key);
          if (a(Argument.Third)) host.write(a(Argument.Third) + i * WORD, value);
        });
    },
    _CFDictionaryApplyFunction: async (a) => {
      for (const [key, value] of store(a(0)).pairs())
        await host.callGuest(a(1), [key, value, a(Argument.Third)]);
    },
    _CFDictionaryAddValue: writer("add"),
    _CFDictionarySetValue: writer("set"),
    _CFDictionaryReplaceValue: writer("replace"),
    _CFDictionaryRemoveValue: (a) => store(a(0)).remove(a(1)),
    _CFDictionaryRemoveAllValues: (a) => store(a(0)).clear(),
  };
}
