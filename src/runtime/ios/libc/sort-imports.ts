import { read32, write32, type GuestMemory } from "../../memory/guest-memory";
import { BlockField } from "../threads/block-runtime";
import { Errno, type ErrnoAddress } from "./bsd-errno";
import { heapSort, type Comparison } from "./darwin-algorithms";
import { ADDRESS_SPACE } from "./guest-imports";
import type { CallGuest, SystemImport } from "./system/types";

/** The smallest element mergesort accepts: half a pointer. */
const MERGESORT_MIN_WIDTH = 2;
const PAIR = 2;
const Sort = { Base: 0, Count: 1, Width: 2, Fourth: 3, Fifth: 4 } as const;
const Search = { Key: 0, Base: 1, Count: 2, Width: 3, Compare: 4 } as const;
const Linear = { Key: 0, Base: 1, CountPointer: 2, Width: 3, Compare: 4 } as const;

/** Stable merge sort of element addresses; the elements are then rewritten in that order. */
async function mergeSort(
  cpu: GuestMemory,
  compare: Comparison,
  base: number,
  count: number,
  width: number,
): Promise<void> {
  let order = Array.from({ length: count }, (_, index) => index);
  for (let run = 1; run < count; run *= PAIR) {
    const merged: number[] = [];
    for (let start = 0; start < count; start += PAIR * run) {
      const middle = Math.min(start + run, count),
        end = Math.min(start + PAIR * run, count);
      let left = start,
        right = middle;
      while (left < middle && right < end) {
        const result =
          (await compare(base + (order[left] ?? 0) * width, base + (order[right] ?? 0) * width)) |
          0;
        merged.push(order[result <= 0 ? left++ : right++] ?? 0);
      }
      while (left < middle) merged.push(order[left++] ?? 0);
      while (right < end) merged.push(order[right++] ?? 0);
    }
    order = merged;
  }
  const original = cpu.read(base, count * width).slice();
  order.forEach((from, to) => {
    cpu.write(base + to * width, original.subarray(from * width, (from + 1) * width));
  });
}

function checkSpan(base: number, count: number, width: number, name: string): void {
  if (base + count * width > ADDRESS_SPACE)
    throw new Error(`Guest ${name} array size overflows its address space`);
}

type Arguments = (n: number) => number;

function comparators(cpu: GuestMemory, callGuest: CallGuest) {
  return {
    block:
      (block: number): Comparison =>
      (left, right) =>
        callGuest(read32(cpu, block + BlockField.Invoke), [block, left, right]),
    thunk:
      (thunk: number, compare: number): Comparison =>
      (left, right) =>
        callGuest(compare, [thunk, left, right]),
    plain:
      (compare: number): Comparison =>
      (left, right) =>
        callGuest(compare, [left, right]),
  };
}

function orderingImports(
  cpu: GuestMemory,
  errno: ErrnoAddress,
  callGuest: CallGuest,
): Record<string, SystemImport> {
  const { block, thunk, plain } = comparators(cpu, callGuest);
  const fail = (code: number): number => {
    write32(cpu, errno(), code);
    return -1;
  };
  const quick = async (compare: Comparison, a: Arguments): Promise<void> => {
    if (a(Sort.Count) <= 1 || !a(Sort.Width)) return;
    checkSpan(a(Sort.Base), a(Sort.Count), a(Sort.Width), "qsort");
    await heapSort(cpu, compare, a(Sort.Base), a(Sort.Count), a(Sort.Width));
  };
  const heap = async (compare: Comparison, a: Arguments): Promise<number> => {
    if (a(Sort.Count) <= 1) return 0;
    if (!a(Sort.Width)) return fail(Errno.Invalid);
    checkSpan(a(Sort.Base), a(Sort.Count), a(Sort.Width), "heapsort");
    await heapSort(cpu, compare, a(Sort.Base), a(Sort.Count), a(Sort.Width));
    return 0;
  };
  const merge = async (compare: Comparison, a: Arguments): Promise<number> => {
    if (a(Sort.Width) < MERGESORT_MIN_WIDTH) return fail(Errno.Invalid);
    if (a(Sort.Count) <= 1) return 0;
    checkSpan(a(Sort.Base), a(Sort.Count), a(Sort.Width), "mergesort");
    await mergeSort(cpu, compare, a(Sort.Base), a(Sort.Count), a(Sort.Width));
    return 0;
  };
  return {
    _qsort_r: (a) => quick(thunk(a(Sort.Fourth), a(Sort.Fifth)), a),
    _qsort_b: (a) => quick(block(a(Sort.Fourth)), a),
    _heapsort: (a) => heap(plain(a(Sort.Fourth)), a),
    _heapsort_b: (a) => heap(block(a(Sort.Fourth)), a),
    _mergesort: (a) => merge(plain(a(Sort.Fourth)), a),
    _mergesort_b: (a) => merge(block(a(Sort.Fourth)), a),
  };
}

/** Sorting and searching variants that take a comparison block or a context pointer. */
export function sortImports(
  cpu: GuestMemory,
  errno: ErrnoAddress,
  callGuest: CallGuest,
): Record<string, SystemImport> {
  const { block, plain } = comparators(cpu, callGuest);
  const bsearch = async (a: Arguments): Promise<number> => {
    const compare = block(a(Search.Compare));
    let low = 0,
      high = a(Search.Count);
    if (!a(Search.Width)) return 0;
    while (low < high) {
      const middle = Math.floor((low + high) / PAIR),
        pointer = a(Search.Base) + middle * a(Search.Width),
        result = (await compare(a(Search.Key), pointer)) | 0;
      if (!result) return pointer;
      if (result > 0) low = middle + 1;
      else high = middle;
    }
    return 0;
  };
  const linear = async (a: Arguments, append: boolean): Promise<number> => {
    const count = read32(cpu, a(Linear.CountPointer)),
      width = a(Linear.Width),
      compare = plain(a(Linear.Compare));
    for (let index = 0; index < count; index++) {
      const pointer = a(Linear.Base) + index * width;
      if (!((await compare(a(Linear.Key), pointer)) | 0)) return pointer;
    }
    if (!append) return 0;
    const end = a(Linear.Base) + count * width;
    cpu.write(end, cpu.read(a(Linear.Key), width).slice());
    write32(cpu, a(Linear.CountPointer), count + 1);
    return end;
  };
  return {
    ...orderingImports(cpu, errno, callGuest),
    _bsearch_b: bsearch,
    _lfind: (a) => linear(a, false),
    _lsearch: (a) => linear(a, true),
  };
}
