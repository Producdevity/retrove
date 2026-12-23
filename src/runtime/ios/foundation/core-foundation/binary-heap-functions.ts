import { comparisonOrder, mergeSorted } from "../host/sorting";
import { allocatorDenied } from "./allocator";
import { CallbackTable, type DataSymbols } from "./data-symbols";
import { describeCollection } from "./description";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const WORD = Uint32Array.BYTES_PER_ELEMENT;
const HEAP = "CFBinaryHeap";
const HEX = 16;
const FANOUT = 2;
/** Word offsets in CFBinaryHeapCallBacks, which follows its version word. */
const HeapCallback = { Retain: 1, Release: 2, Description: 3, Compare: 4 } as const;
/** Word offsets in CFBinaryHeapCompareContext. */
const CompareContext = { Info: 1, Retain: 2, Release: 3, Description: 4 } as const;

interface HeapOperations {
  retain(value: number): Promise<number>;
  release(value: number): Promise<void>;
  compare(left: number, right: number): Promise<number>;
  describe(value: number): Promise<string>;
}
interface HeapState {
  readonly operations: HeapOperations;
  readonly values: number[];
  readonly releaseInfo: () => Promise<void>;
  readonly retainInfo: () => Promise<number>;
}

/** CFBinaryHeap: a min-heap ordered by the compare callback of its CFBinaryHeapCallBacks. */
export function binaryHeapFunctions(
  host: CoreFoundationHost,
  symbols: DataSymbols,
): Record<string, CoreFoundationFunction> {
  host.hostClass(HEAP, "NSObject");
  const heaps = new Map<number, HeapState>();
  const state = (pointer: number): HeapState => {
    const found = heaps.get(pointer);
    if (!found) throw new Error("Invalid CFBinaryHeap.");
    return found;
  };
  const operations = (callbacks: number, info: number): HeapOperations => {
    if (symbols.isTable(callbacks, CallbackTable.StringHeap)) return stringOperations(host);
    const word = (slot: number): number => (callbacks ? host.read(callbacks + slot * WORD) : 0);
    const [retain, release, describe, compare] = [
      word(HeapCallback.Retain),
      word(HeapCallback.Release),
      word(HeapCallback.Description),
      word(HeapCallback.Compare),
    ];
    return {
      retain: async (value) => (retain ? host.callGuest(retain, [0, value]) : value),
      release: async (value) => {
        if (release) await host.callGuest(release, [0, value]);
      },
      compare: async (left, right) =>
        compare
          ? comparisonOrder(await host.callGuest(compare, [left, right, info]))
          : left - right,
      describe: async (value) => {
        if (!describe) return `0x${value.toString(HEX)}`;
        const description = await host.callGuest(describe, [value]);
        const text = host.text(description);
        await host.release(description);
        return text;
      },
    };
  };
  const create = (callbacks: number, context: number): number => {
    const word = (slot: number): number => (context ? host.read(context + slot * WORD) : 0);
    const rawInfo = word(CompareContext.Info);
    const [retain, release] = [word(CompareContext.Retain), word(CompareContext.Release)];
    const pointer = host.alloc(host.names.get(HEAP) ?? 0);
    heaps.set(pointer, {
      operations: operations(callbacks, rawInfo),
      values: [],
      retainInfo: async () => (retain ? host.callGuest(retain, [rawInfo]) : rawInfo),
      releaseInfo: async () => {
        if (release) await host.callGuest(release, [rawInfo]);
      },
    });
    return pointer;
  };
  installHeapMethods(host, heaps, state);
  return heapFunctions(host, state, create, heaps);
}

function stringOperations(host: CoreFoundationHost): HeapOperations {
  return {
    retain: async (value) => host.retain(value),
    release: (value) => host.release(value),
    compare: async (left, right) => comparisonOrder(await host.send(left, "compare:", [right])),
    describe: async (value) => host.foundation.described(value),
  };
}

/** Exchanges what is there now: another thread may have changed the heap during a comparison. */
function exchange(values: number[], left: number, right: number): void {
  const [first, second] = [values[left], values[right]];
  if (first === undefined || second === undefined) return;
  values[left] = second;
  values[right] = first;
}

async function siftUp(target: HeapState, start: number): Promise<void> {
  const { values, operations } = target;
  let index = start;
  while (index > 0) {
    const parent = Math.floor((index - 1) / FANOUT);
    const [child, above] = [values[index] ?? 0, values[parent] ?? 0];
    if ((await operations.compare(above, child)) <= 0) return;
    exchange(values, parent, index);
    index = parent;
  }
}

async function siftDown(target: HeapState): Promise<void> {
  const { values, operations } = target;
  let index = 0;
  for (;;) {
    let smallest = index;
    for (const child of [index * FANOUT + 1, index * FANOUT + FANOUT])
      if (
        child < values.length &&
        (await operations.compare(values[child] ?? 0, values[smallest] ?? 0)) < 0
      )
        smallest = child;
    if (smallest === index) return;
    exchange(values, smallest, index);
    index = smallest;
  }
}

async function pushValue(target: HeapState, value: number): Promise<void> {
  target.values.push(await target.operations.retain(value));
  await siftUp(target, target.values.length - 1);
}

async function popMinimum(target: HeapState): Promise<void> {
  const { values } = target;
  const first = values[0];
  const last = values.pop();
  if (first === undefined || last === undefined) return;
  if (values.length) {
    values[0] = last;
    await siftDown(target);
  }
  await target.operations.release(first);
}

const sorted = (target: HeapState): Promise<number[]> =>
  mergeSorted(target.values, (left, right) => target.operations.compare(left, right));

async function countOf(target: HeapState, value: number): Promise<number> {
  let count = 0;
  for (const item of target.values)
    if ((await target.operations.compare(value, item)) === 0) count++;
  return count;
}

function heapFunctions(
  host: CoreFoundationHost,
  state: (pointer: number) => HeapState,
  create: (callbacks: number, context: number) => number,
  heaps: Map<number, HeapState>,
): Record<string, CoreFoundationFunction> {
  const copy = async (source: number): Promise<number> => {
    const from = state(source);
    const pointer = host.alloc(host.names.get(HEAP) ?? 0);
    const target: HeapState = { ...from, values: [] };
    heaps.set(pointer, target);
    await from.retainInfo();
    for (const value of from.values) target.values.push(await target.operations.retain(value));
    return pointer;
  };
  return {
    _CFBinaryHeapCreate: (a) =>
      allocatorDenied(host, a(0)) ? 0 : create(a(Argument.Third), a(Argument.Fourth)),
    _CFBinaryHeapCreateCopy: (a) => (allocatorDenied(host, a(0)) ? 0 : copy(a(Argument.Third))),
    _CFBinaryHeapGetCount: (a) => state(a(0)).values.length,
    _CFBinaryHeapGetCountOfValue: (a) => countOf(state(a(0)), a(1)),
    _CFBinaryHeapContainsValue: async (a) => Number((await countOf(state(a(0)), a(1))) > 0),
    _CFBinaryHeapGetMinimum: (a) => state(a(0)).values[0] ?? 0,
    _CFBinaryHeapGetMinimumIfPresent: (a) => {
      const [first] = state(a(0)).values;
      if (first === undefined) return 0;
      if (a(1)) host.write(a(1), first);
      return 1;
    },
    _CFBinaryHeapGetValues: async (a) => {
      (await sorted(state(a(0)))).forEach((value, i) => host.write(a(1) + i * WORD, value));
    },
    _CFBinaryHeapApplyFunction: async (a) => {
      for (const value of await sorted(state(a(0))))
        await host.callGuest(a(1), [value, a(Argument.Third)]);
    },
    _CFBinaryHeapAddValue: (a) => pushValue(state(a(0)), a(1)),
    _CFBinaryHeapRemoveMinimumValue: (a) => popMinimum(state(a(0))),
    _CFBinaryHeapRemoveAllValues: async (a) => {
      const target = state(a(0));
      for (const value of target.values.splice(0)) await target.operations.release(value);
    },
  };
}

function installHeapMethods(
  host: CoreFoundationHost,
  heaps: Map<number, HeapState>,
  state: (pointer: number) => HeapState,
): void {
  host.method(HEAP, false, "dealloc", async (self) => {
    const target = state(self);
    for (const value of target.values.splice(0)) await target.operations.release(value);
    await target.releaseInfo();
    heaps.delete(self);
    host.destroy(self);
  });
  host.method(HEAP, false, "hash", (self) => state(self).values.length);
  host.method(HEAP, false, "description", async (self) => {
    const target = state(self);
    const lines: string[] = [];
    for (const value of await sorted(target)) lines.push(await target.operations.describe(value));
    return host.autorelease(host.makeString(describeCollection(HEAP, self, lines.length, lines)));
  });
}
