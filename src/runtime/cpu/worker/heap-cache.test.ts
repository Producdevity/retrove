import { expect, test } from "vite-plus/test";
import { allocationImports } from "../../ios/libc/system/memory-imports";
import { GuestLayout } from "../../memory/guest-layout";
import { Heap } from "../../memory/guest-memory";
import { CLASS_CAPACITY, FREE_CAPACITY, HeapReserve, LocalHeap, SIZE_CLASSES } from "./heap-cache";
import { heapImports } from "./local-heap";
import { Forward, type LocalImport } from "./local-import-types";

const BYTES = 0x10_0000;

/** Guest memory over the first megabyte of the heap range; mapping is free. */
function guest() {
  const bytes = new Uint8Array(BYTES),
    at = (address: number) => address - GuestLayout.HeapBase;
  return {
    read: (address: number, size: number) => bytes.slice(at(address), at(address) + size),
    write: (address: number, data: Uint8Array) => bytes.set(data, at(address)),
    map: () => undefined,
  };
}

function setup() {
  const memory = guest(),
    heap = new Heap(memory),
    reserve = new HeapReserve(heap);
  let rings = 0;
  const local = new LocalHeap(reserve.buffer, () => rings++);
  const imports = heapImports(memory, local);
  const main = allocationImports(memory, heap);
  const call = (run: LocalImport | undefined, ...args: number[]) => {
    if (!run) throw new Error("No such import");
    return run((index) => args[index] ?? 0);
  };
  return {
    memory,
    heap,
    reserve,
    local,
    rings: () => rings,
    worker: (name: string, ...args: number[]) => call(imports[name], ...args),
    main: (name: string, ...args: number[]) => {
      const run = main[name];
      if (!run) throw new Error("No such import");
      const result = run((index) => args[index] ?? 0);
      if (result instanceof Promise) throw new Error("Allocation imports are synchronous");
      return result;
    },
  };
}

test("a block the worker took is live on the main heap: it is measured, resized and freed there", () => {
  const t = setup();
  t.reserve.service();
  const block = t.worker("_malloc", 24);
  expect(typeof block).toBe("number");
  expect(t.main("_malloc_size", Number(block))).toBe(32);
  t.memory.write(Number(block), Uint8Array.of(1, 2, 3, 4));
  const grown = Number(t.main("_realloc", Number(block), 1000));
  expect([...t.memory.read(grown, 4)]).toEqual([1, 2, 3, 4]);
  expect(t.heap.live.has(Number(block))).toBe(false);
  t.main("_free", grown);
  expect(t.heap.live.has(grown)).toBe(false);
});

test("the worker frees blocks the main thread allocated once the main thread services its ring", () => {
  const t = setup();
  t.reserve.service();
  const block = Number(t.main("_malloc", 100));
  expect(t.worker("_free", block)).toBeUndefined();
  expect(t.heap.live.has(block)).toBe(true);
  t.reserve.service();
  expect(t.heap.live.has(block)).toBe(false);
  expect(t.worker("_free", 0)).toBeUndefined();
});

test("misaligned frees report an error without releasing the enclosing allocation", async () => {
  const t = setup();
  const block = Number(t.main("_malloc", 32));
  const warnings: string[] = [];
  const { _free: free } = allocationImports(t.memory, t.heap, (message) => warnings.push(message));
  if (!free) throw new Error("Missing free");
  t.memory.write(block, new Uint8Array([1, 2, 3]));
  expect(t.worker("_free", block + 8)).toBe(Forward);
  t.reserve.service();
  await free(() => block + 8);
  await free(() => block + 4);
  expect(warnings).toHaveLength(1);
  expect(t.heap.live.has(block)).toBe(true);
  expect(t.memory.read(block, 3)).toEqual(new Uint8Array([1, 2, 3]));
  await free(() => block);
  expect(t.heap.live.has(block)).toBe(false);
  expect(() => free(() => block)).toThrow("Invalid guest free");
});

test("sizes, zero size and alignment match the main heap", () => {
  const t = setup();
  t.reserve.service();
  for (const bytes of [0, 1, 16, 17, 255, 256]) {
    const block = Number(t.worker("__Znwj", bytes));
    expect(block % 16).toBe(0);
    expect(t.heap.live.get(block)).toBe(Math.ceil(Math.max(1, bytes) / 16) * 16);
  }
  expect(t.worker("_malloc", 257)).toBe(Forward);
  expect(t.worker("_calloc", 0x1_0000, 0x1_0001)).toBe(Forward);
  expect(t.reserve.misses).toBe(0);
});

test("calloc from the cache zeroes the requested bytes", () => {
  const t = setup();
  t.reserve.service();
  const dirty = Number(t.worker("_malloc", 40));
  t.memory.write(dirty, new Uint8Array(40).fill(0xff));
  t.worker("_free", dirty);
  t.reserve.service();
  const blocks = Array.from({ length: 8 }, () => Number(t.worker("_calloc", 5, 8)));
  for (const block of blocks) expect([...t.memory.read(block, 40)]).toEqual(Array(40).fill(0));
});

test("an empty size class forwards, counts a miss and grows its level", () => {
  const t = setup();
  t.reserve.service();
  const taken: number[] = [];
  for (let value = t.worker("_malloc", 8); value !== Forward; value = t.worker("_malloc", 8))
    taken.push(Number(value));
  expect(taken.length).toBe(8);
  expect(t.rings()).toBe(1);
  expect(t.reserve.misses).toBe(1);
  t.reserve.service();
  let refilled = 0;
  while (t.worker("_malloc", 8) !== Forward) refilled++;
  expect(refilled).toBe(16);
});

test("a full free ring forwards the free to the main thread", () => {
  const t = setup();
  const blocks = Array.from({ length: FREE_CAPACITY + 1 }, () => t.heap.alloc(64));
  const results = blocks.map((block) => t.worker("__ZdlPv", block));
  expect(results.slice(0, FREE_CAPACITY).every((result) => result === undefined)).toBe(true);
  expect(results[FREE_CAPACITY]).toBe(Forward);
  t.reserve.reclaim();
  expect(t.heap.live.size).toBe(1);
});

test("with the heap exhausted the cache stays empty and allocations forward to fail as before", () => {
  const t = setup();
  const span = GuestLayout.HeapLimit - GuestLayout.HeapBase;
  expect(t.heap.alloc(span - 64)).not.toBe(0);
  t.reserve.service();
  const filled = t.heap.live.size - 1;
  expect(filled).toBeLessThanOrEqual(4);
  for (let index = 0; index < filled; index++) expect(t.worker("_malloc", 0)).not.toBe(Forward);
  expect(t.worker("_malloc", 0)).toBe(Forward);
  expect(t.main("_malloc", 0)).toBe(0);
  expect(t.main("_calloc", 1, 1)).toBe(0);
});

test("memory stays bounded when one thread allocates and another frees", () => {
  const t = setup(),
    other = new HeapReserve(t.heap),
    freer = new LocalHeap(other.buffer, () => undefined);
  const rounds = 50_000,
    pending: number[] = [];
  for (let round = 0; round < rounds; round++) {
    const value = t.worker("_malloc", 48);
    if (value === Forward) {
      t.reserve.service();
      other.service();
      continue;
    }
    pending.push(Number(value));
    if (pending.length > 20) {
      const block = pending.shift() ?? 0;
      if (!freer.give(block)) t.heap.free(block);
    }
  }
  const cached = CLASS_CAPACITY * SIZE_CLASSES * 256 * 2;
  expect(t.heap.next - GuestLayout.HeapBase).toBeLessThan(cached);
  for (const block of pending) t.heap.free(block);
  t.reserve.reclaim();
  other.reclaim();
  expect(t.heap.live.size).toBe(0);
});
