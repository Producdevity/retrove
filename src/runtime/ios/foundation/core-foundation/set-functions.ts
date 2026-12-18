import { readWords, type CollectionFactory } from "./collection-factory";
import { indexOfValue, listStore, type ListStore } from "./stores";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const WORD = Uint32Array.BYTES_PER_ELEMENT;

export function setFunctions(
  host: CoreFoundationHost,
  factory: CollectionFactory,
): Record<string, CoreFoundationFunction> {
  const store = (pointer: number): ListStore => listStore(host, factory.collections, pointer);
  const guarded =
    (create: CoreFoundationFunction): CoreFoundationFunction =>
    (a) =>
      factory.denied(a(0)) ? 0 : create(a);
  const find = (a: (index: number) => number) => indexOfValue(store(a(0)), a(1));
  const member = async (a: (index: number) => number): Promise<number> => {
    const index = await find(a);
    return index < 0 ? 0 : (store(a(0)).list[index] ?? 0);
  };
  const write =
    (add: boolean, replace: boolean): CoreFoundationFunction =>
    async (a) => {
      const target = store(a(0)),
        index = await find(a);
      if (index < 0 ? !add : !replace) return;
      const added = await target.behaviour.retain(a(1));
      if (index < 0) target.list.push(added);
      else {
        const [old] = target.list.splice(index, 1, added);
        if (old !== undefined) await target.behaviour.release(old);
      }
    };
  return {
    _CFSetCreate: guarded((a) =>
      factory.set(a(Argument.Fourth), readWords(host, a(1), a(Argument.Third)), false),
    ),
    _CFSetCreateMutable: guarded((a) => factory.set(a(Argument.Third), [], true)),
    _CFSetCreateCopy: guarded((a) => factory.copySet(a(1), false)),
    _CFSetCreateMutableCopy: guarded((a) => factory.copySet(a(Argument.Third), true)),
    _CFSetGetCount: (a) => store(a(0)).list.length,
    _CFSetGetCountOfValue: async (a) => Number((await find(a)) >= 0),
    _CFSetContainsValue: async (a) => Number((await find(a)) >= 0),
    _CFSetGetValue: member,
    _CFSetGetValueIfPresent: async (a) => {
      const index = await find(a);
      if (index >= 0 && a(Argument.Third))
        host.write(a(Argument.Third), store(a(0)).list[index] ?? 0);
      return Number(index >= 0);
    },
    _CFSetGetValues: (a) => {
      store(a(0)).list.forEach((value, i) => host.write(a(1) + i * WORD, value));
    },
    _CFSetApplyFunction: async (a) => {
      for (const value of [...store(a(0)).list])
        await host.callGuest(a(1), [value, a(Argument.Third)]);
    },
    _CFSetAddValue: write(true, false),
    _CFSetSetValue: write(true, true),
    _CFSetReplaceValue: write(false, true),
    _CFSetRemoveValue: async (a) => {
      const target = store(a(0)),
        index = await find(a);
      if (index < 0) return;
      const [old] = target.list.splice(index, 1);
      if (old !== undefined) await target.behaviour.release(old);
    },
    _CFSetRemoveAllValues: async (a) => {
      const target = store(a(0));
      for (const value of target.list.splice(0)) await target.behaviour.release(value);
    },
  };
}
