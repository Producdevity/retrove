import { move, write32, type GuestMemory } from "../../memory/guest-memory";
import { ADDRESS_SPACE, type GuestImport } from "./guest-imports";
import { exactDivide } from "./pure-math";
import { randomImports } from "./random";
import { secureRandomImports } from "./secure-random";

const MULTIPLIER = 16807;
const MODULUS = 2147483647;
const ZERO_SEED_REPLACEMENT = 123459876;
const HEAP_ARITY = 2;
const MINIMUM_SORT_COUNT = 2;
const PATTERN_CHUNK = 65536;
const PATTERN_SIZES = { Word: 4, Double: 8, Quad: 16 } as const;
const Sort = { Base: 0, Count: 1, Width: 2, Compare: 3 } as const;
const Search = { Key: 0, Base: 1, Count: 2, Width: 3, Compare: 4 } as const;
const Division = { Dividend: 0, Divisor: 1, Remainder: 2 } as const;
const Pattern = { Destination: 0, Source: 1, Length: 2 } as const;

type CallGuest = (target: number, args: number[]) => Promise<number>;

export type Comparison = (left: number, right: number) => Promise<number>;

/** Heap sort over `count` elements of `width` bytes at `base`; `compare` receives element addresses. */
export async function heapSort(
  cpu: GuestMemory,
  compare: Comparison,
  base: number,
  count: number,
  width: number,
): Promise<void> {
  const ptr = (index: number): number => base + index * width;
  const before = async (left: number, right: number): Promise<number> =>
    (await compare(ptr(left), ptr(right))) | 0;
  function swap(left: number, right: number): void {
    const bytes = cpu.read(ptr(left), width).slice();
    move(cpu, ptr(left), ptr(right), width);
    cpu.write(ptr(right), bytes);
  }
  async function down(start: number, end: number): Promise<void> {
    let root = start;
    for (let child = root * HEAP_ARITY + 1; child < end; child = root * HEAP_ARITY + 1) {
      if (child + 1 < end && (await before(child, child + 1)) < 0) child++;
      if ((await before(root, child)) >= 0) break;
      swap(root, child);
      root = child;
    }
  }
  for (let start = Math.floor(count / HEAP_ARITY) - 1; start >= 0; start--)
    await down(start, count);
  for (let end = count - 1; end > 0; end--) {
    swap(0, end);
    await down(0, end);
  }
}

/** memset_pattern4, 8 and 16: repeat the pattern over the buffer, truncating the last copy. */
function patternImports(cpu: GuestMemory): Record<string, GuestImport> {
  return Object.fromEntries(
    Object.values(PATTERN_SIZES).map((size): [string, GuestImport] => [
      `_memset_pattern${size}`,
      (a) => {
        const address = a(Pattern.Destination),
          length = a(Pattern.Length);
        if (!length) return;
        const pattern = cpu.read(a(Pattern.Source), size).slice(),
          buffer = new Uint8Array(Math.min(PATTERN_CHUNK, length));
        for (let i = 0; i < buffer.length; i += size)
          buffer.set(pattern.subarray(0, Math.min(size, buffer.length - i)), i);
        for (let i = 0; i < length; i += buffer.length)
          cpu.write(address + i, buffer.subarray(0, Math.min(buffer.length, length - i)));
      },
    ]),
  );
}

export function darwinAlgorithms(
  cpu: GuestMemory,
  callGuest: CallGuest,
): Record<string, GuestImport> {
  let seed = 1;
  return {
    ...randomImports(),
    ...secureRandomImports({ write: (pointer, bytes) => cpu.write(pointer, bytes) }),
    ___udivmodsi4: (a) => {
      const dividend = a(Division.Dividend) >>> 0,
        divisor = a(Division.Divisor) >>> 0,
        quotient = exactDivide(dividend, divisor);
      if (a(Division.Remainder)) write32(cpu, a(Division.Remainder), dividend - quotient * divisor);
      return quotient;
    },
    _bsearch: async (a) => {
      const key = a(Search.Key),
        base = a(Search.Base),
        count = a(Search.Count),
        width = a(Search.Width),
        compare = a(Search.Compare);
      if (!width) return 0;
      if (base + count * width > ADDRESS_SPACE)
        throw new Error("Guest bsearch array size overflows its address space");
      let low = 0,
        high = count;
      while (low < high) {
        const mid = Math.floor((high + low) / HEAP_ARITY),
          ptr = base + mid * width;
        const result = (await callGuest(compare, [key, ptr])) | 0;
        if (!result) return ptr;
        if (result > 0) low = mid + 1;
        else high = mid;
      }
      return 0;
    },
    _qsort: async (a) => {
      const base = a(Sort.Base),
        count = a(Sort.Count),
        width = a(Sort.Width),
        compare = a(Sort.Compare);
      if (count < MINIMUM_SORT_COUNT || !width) return;
      if (base + count * width > ADDRESS_SPACE)
        throw new Error("Guest qsort array size overflows its address space");
      await heapSort(cpu, (left, right) => callGuest(compare, [left, right]), base, count, width);
    },
    _srand: (a) => {
      seed = a(0);
    },
    _sranddev: () => {
      seed = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
    },
    _rand: () => {
      seed = ((seed || ZERO_SEED_REPLACEMENT) * MULTIPLIER) % MODULUS;
      return seed;
    },
    ...patternImports(cpu),
  };
}
