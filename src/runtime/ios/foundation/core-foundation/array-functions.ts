import { comparisonOrder, mergeSorted, reorder } from "../host/sorting";
import { at } from "./collections";
import { readWords, type CollectionFactory } from "./collection-factory";
import { indexOfValue, listStore, type ListStore } from "./stores";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const WORD = Uint32Array.BYTES_PER_ELEMENT;
const RANGE_ERROR = "CFRange outside collection";
type Arguments = (index: number) => number;

/** The location and length that follow `first` in an argument list, checked against `count`. */
export function rangeAt(a: Arguments, first: number, count: number) {
  const [start, length] = [a(first), a(first + 1)];
  if (start < 0 || length < 0 || start + length > count) throw new Error(RANGE_ERROR);
  return { start, end: start + length, length };
}

function arrayQueries(
  host: CoreFoundationHost,
  factory: CollectionFactory,
): Record<string, CoreFoundationFunction> {
  const { collections } = factory;
  const store = (pointer: number): ListStore => listStore(host, collections, pointer);
  const firstIndex = (a: Arguments): Promise<number> => {
    const target = store(a(0)),
      { start, end } = rangeAt(a, 1, target.list.length);
    return indexOfValue(target, a(Argument.Fourth), start, end);
  };
  const matches = async (a: Arguments): Promise<number[]> => {
    const target = store(a(0)),
      { start, end } = rangeAt(a, 1, target.list.length),
      found: number[] = [];
    for (let i = start; i < end; i++)
      if (await target.behaviour.equal(at(target.list, i), a(Argument.Fourth))) found.push(i);
    return found;
  };
  return {
    _CFArrayGetCount: (a) => collections.array(a(0)).length,
    _CFArrayGetValueAtIndex: (a) => at(collections.array(a(0)), a(1)),
    _CFArrayGetValues: (a) => {
      const list = collections.array(a(0)),
        { start, end } = rangeAt(a, 1, list.length);
      list
        .slice(start, end)
        .forEach((value, i) => host.write(a(Argument.Fourth) + i * WORD, value));
    },
    _CFArrayApplyFunction: async (a) => {
      const list = collections.array(a(0)),
        { start, end } = rangeAt(a, 1, list.length);
      for (const value of list.slice(start, end))
        await host.callGuest(a(Argument.Fourth), [value, a(Argument.Fifth)]);
    },
    _CFArrayGetCountOfValue: async (a) => (await matches(a)).length,
    _CFArrayGetFirstIndexOfValue: firstIndex,
    _CFArrayGetLastIndexOfValue: async (a) => (await matches(a)).at(-1) ?? -1,
    _CFArrayContainsValue: async (a) => Number((await firstIndex(a)) >= 0),
    _CFArrayBSearchValues: async (a) => {
      const target = store(a(0)),
        { start, length } = rangeAt(a, 1, target.list.length);
      const [value, comparator, context] = [
        a(Argument.Fourth),
        a(Argument.Fifth),
        a(Argument.Sixth),
      ];
      let base = start,
        remaining = length;
      while (remaining > 0) {
        const probe = base + (remaining >> 1);
        const order = comparisonOrder(
          await host.callGuest(comparator, [value, at(target.list, probe), context]),
        );
        if (order === 0) return probe;
        remaining = order < 0 ? remaining >> 1 : (remaining >> 1) + (remaining & 1) - 1;
        if (order > 0) base = probe + 1;
      }
      return base;
    },
  };
}

function arrayEdits(
  host: CoreFoundationHost,
  factory: CollectionFactory,
): Record<string, CoreFoundationFunction> {
  const store = (pointer: number): ListStore => listStore(host, factory.collections, pointer);
  const retained = async (target: ListStore, values: readonly number[]): Promise<number[]> => {
    const result: number[] = [];
    for (const value of values) result.push(await target.behaviour.retain(value));
    return result;
  };
  const release = async (target: ListStore, values: readonly number[]) => {
    for (const value of values) await target.behaviour.release(value);
  };
  const insert = async (target: ListStore, index: number, values: readonly number[]) => {
    if (index < 0 || index > target.list.length) throw new Error(RANGE_ERROR);
    target.list.splice(index, 0, ...(await retained(target, values)));
  };
  return {
    _CFArrayAppendValue: async (a) => {
      const target = store(a(0));
      await insert(target, target.list.length, [a(1)]);
    },
    _CFArrayInsertValueAtIndex: async (a) => insert(store(a(0)), a(1), [a(Argument.Third)]),
    _CFArraySetValueAtIndex: async (a) => {
      const target = store(a(0));
      if (a(1) > target.list.length) throw new Error(RANGE_ERROR);
      const [added] = await retained(target, [a(Argument.Third)]);
      const [old] = target.list.splice(a(1), a(1) === target.list.length ? 0 : 1, added ?? 0);
      if (old !== undefined) await target.behaviour.release(old);
    },
    _CFArrayRemoveValueAtIndex: async (a) => {
      const target = store(a(0));
      at(target.list, a(1));
      await release(target, target.list.splice(a(1), 1));
    },
    _CFArrayRemoveAllValues: async (a) => {
      const target = store(a(0));
      await release(target, target.list.splice(0));
    },
    _CFArrayReplaceValues: async (a) => {
      const target = store(a(0)),
        { start, length } = rangeAt(a, 1, target.list.length);
      const added = await retained(target, readWords(host, a(Argument.Fourth), a(Argument.Fifth)));
      await release(target, target.list.splice(start, length, ...added));
    },
    _CFArrayExchangeValuesAtIndices: (a) => {
      const { list } = store(a(0));
      const [first, second] = [at(list, a(1)), at(list, a(Argument.Third))];
      list[a(1)] = second;
      list[a(Argument.Third)] = first;
    },
    _CFArrayAppendArray: async (a) => {
      const target = store(a(0)),
        source = factory.collections.array(a(1));
      const { start, end } = rangeAt(a, Argument.Third, source.length);
      await insert(target, target.list.length, source.slice(start, end));
    },
    _CFArraySortValues: async (a) => {
      const target = store(a(0)),
        size = target.list.length,
        { start, end } = rangeAt(a, 1, size);
      const sorted = await mergeSorted(target.list.slice(start, end), async (left, right) =>
        comparisonOrder(await host.callGuest(a(Argument.Fourth), [left, right, a(Argument.Fifth)])),
      );
      reorder(target.list, sorted, start, end === size ? undefined : end);
    },
  };
}

export function arrayFunctions(
  host: CoreFoundationHost,
  factory: CollectionFactory,
): Record<string, CoreFoundationFunction> {
  const guarded =
    (create: CoreFoundationFunction): CoreFoundationFunction =>
    (a) =>
      factory.denied(a(0)) ? 0 : create(a);
  return {
    ...arrayQueries(host, factory),
    ...arrayEdits(host, factory),
    _CFArrayCreate: guarded((a) =>
      factory.array(a(Argument.Fourth), readWords(host, a(1), a(Argument.Third)), false),
    ),
    _CFArrayCreateMutable: guarded((a) => factory.array(a(Argument.Third), [], true)),
    _CFArrayCreateCopy: guarded((a) => factory.copyArray(a(1), false)),
    _CFArrayCreateMutableCopy: guarded((a) => factory.copyArray(a(Argument.Third), true)),
  };
}
