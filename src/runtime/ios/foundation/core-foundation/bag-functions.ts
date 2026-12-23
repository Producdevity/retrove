import { allocatorDenied } from "./allocator";
import { readWords } from "./collection-factory";
import type { Behaviour, Collections } from "./collections";
import { CallbackTable, type DataSymbols } from "./data-symbols";
import { describeCollection } from "./description";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const WORD = Uint32Array.BYTES_PER_ELEMENT;
const BAG = "CFBag";
const MUTABLE_BAG = "CFMutableBag";
const IMMUTABLE_ERROR = "Cannot mutate an immutable CFBag.";

interface Entry {
  value: number;
  count: number;
}
interface BagState {
  readonly behaviour: Behaviour;
  readonly entries: Entry[];
  readonly mutable: boolean;
}

async function find(target: BagState, value: number): Promise<Entry | undefined> {
  for (const entry of target.entries)
    if ((await target.behaviour.equal(entry.value, value)) && target.entries.includes(entry))
      return entry;
  return undefined;
}
async function add(target: BagState, value: number): Promise<void> {
  const entry = await find(target, value);
  if (entry) entry.count++;
  else target.entries.push({ value: await target.behaviour.retain(value), count: 1 });
}
async function replace(target: BagState, entry: Entry, value: number): Promise<void> {
  let unused = await target.behaviour.retain(value);
  if (target.entries.includes(entry)) [entry.value, unused] = [unused, entry.value];
  await target.behaviour.release(unused);
}
async function clear(target: BagState): Promise<void> {
  for (const entry of target.entries.splice(0)) await target.behaviour.release(entry.value);
}
const expanded = (target: BagState): number[] =>
  target.entries.flatMap((entry) => Array.from({ length: entry.count }, () => entry.value));

/** CFBag: a multiset whose values are kept once and counted, as CFBasicHash does. */
export function bagFunctions(
  host: CoreFoundationHost,
  collections: Collections,
  symbols: DataSymbols,
): Record<string, CoreFoundationFunction> {
  const bags = new Map<number, BagState>();
  host.hostClass(BAG, "NSObject");
  host.hostClass(MUTABLE_BAG, BAG);
  const state = (pointer: number): BagState => {
    const found = bags.get(pointer);
    if (!found) throw new Error("Invalid CFBag.");
    return found;
  };
  const editable = (pointer: number): BagState => {
    const found = state(pointer);
    if (!found.mutable) throw new Error(IMMUTABLE_ERROR);
    return found;
  };
  const behaviourFor = (callbacks: number): Behaviour => {
    const foundation = collections.foundation();
    if (symbols.isTable(callbacks, CallbackTable.Bag)) return foundation;
    if (symbols.isTable(callbacks, CallbackTable.CopyBag))
      return { ...foundation, retain: async (value) => host.makeString(host.text(value)) };
    return collections.behaviour(collections.capture(callbacks));
  };
  const create = (behaviour: Behaviour, mutable: boolean): number => {
    const pointer = host.alloc(host.names.get(mutable ? MUTABLE_BAG : BAG) ?? 0);
    bags.set(pointer, { behaviour, entries: [], mutable });
    return pointer;
  };
  const copy = async (source: number, mutable: boolean): Promise<number> => {
    const from = state(source);
    const pointer = create(from.behaviour, mutable);
    const target = state(pointer);
    for (const entry of from.entries)
      target.entries.push({
        value: await target.behaviour.retain(entry.value),
        count: entry.count,
      });
    return pointer;
  };
  const filled = async (behaviour: Behaviour, values: number[]): Promise<number> => {
    const pointer = create(behaviour, false);
    for (const value of values) await add(state(pointer), value);
    return pointer;
  };
  const guarded =
    (make: CoreFoundationFunction): CoreFoundationFunction =>
    (a) =>
      allocatorDenied(host, a(0)) ? 0 : make(a);
  installObjectMethods(host, bags, state);
  return {
    _CFBagCreate: guarded((a) =>
      filled(behaviourFor(a(Argument.Fourth)), readWords(host, a(1), a(Argument.Third))),
    ),
    _CFBagCreateMutable: guarded((a) => create(behaviourFor(a(Argument.Third)), true)),
    _CFBagCreateCopy: guarded((a) => copy(a(1), false)),
    _CFBagCreateMutableCopy: guarded((a) => copy(a(Argument.Third), true)),
    ...bagQueries(host, state),
    ...bagMutations(editable),
  };
}

function installObjectMethods(
  host: CoreFoundationHost,
  bags: Map<number, BagState>,
  state: (pointer: number) => BagState,
): void {
  host.method(BAG, false, "dealloc", async (self) => {
    await clear(state(self));
    bags.delete(self);
    host.destroy(self);
  });
  host.method(BAG, false, "hash", (self) => state(self).entries.length);
  host.method(BAG, false, "isEqual:", async (self, a) => {
    const other = bags.get(a(0));
    if (self === a(0)) return 1;
    const mine = state(self);
    if (!other || other.entries.length !== mine.entries.length) return 0;
    for (const entry of mine.entries)
      if ((await find(other, entry.value))?.count !== entry.count) return 0;
    return 1;
  });
  host.method(BAG, false, "description", async (self) => {
    const { entries } = state(self);
    const lines: string[] = [];
    for (const { value, count } of entries)
      lines.push(`${await host.foundation.described(value)} (${count})`);
    const total = expanded(state(self)).length;
    return host.autorelease(host.makeString(describeCollection(BAG, self, total, lines)));
  });
}

function bagQueries(
  host: CoreFoundationHost,
  state: (pointer: number) => BagState,
): Record<string, CoreFoundationFunction> {
  return {
    _CFBagGetCount: (a) => expanded(state(a(0))).length,
    _CFBagGetCountOfValue: async (a) => (await find(state(a(0)), a(1)))?.count ?? 0,
    _CFBagContainsValue: async (a) => Number(Boolean(await find(state(a(0)), a(1)))),
    _CFBagGetValue: async (a) => (await find(state(a(0)), a(1)))?.value ?? 0,
    _CFBagGetValueIfPresent: async (a) => {
      const entry = await find(state(a(0)), a(1));
      if (entry && a(Argument.Third)) host.write(a(Argument.Third), entry.value);
      return Number(Boolean(entry));
    },
    _CFBagGetValues: (a) => {
      expanded(state(a(0))).forEach((value, i) => host.write(a(1) + i * WORD, value));
    },
    _CFBagApplyFunction: async (a) => {
      for (const value of expanded(state(a(0))))
        await host.callGuest(a(1), [value, a(Argument.Third)]);
    },
  };
}

function bagMutations(
  editable: (pointer: number) => BagState,
): Record<string, CoreFoundationFunction> {
  return {
    _CFBagAddValue: (a) => add(editable(a(0)), a(1)),
    _CFBagReplaceValue: async (a) => {
      const target = editable(a(0)),
        entry = await find(target, a(1));
      if (entry) await replace(target, entry, a(1));
    },
    _CFBagSetValue: async (a) => {
      const target = editable(a(0)),
        entry = await find(target, a(1));
      if (entry) await replace(target, entry, a(1));
      else await add(target, a(1));
    },
    _CFBagRemoveValue: async (a) => {
      const target = editable(a(0)),
        entry = await find(target, a(1));
      if (!entry || --entry.count > 0) return;
      target.entries.splice(target.entries.indexOf(entry), 1);
      await target.behaviour.release(entry.value);
    },
    _CFBagRemoveAllValues: (a) => clear(editable(a(0))),
  };
}
