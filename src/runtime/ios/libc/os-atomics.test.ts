import { describe, expect, test } from "vite-plus/test";
import { GuestView } from "../../graphics/remote/guest-view";
import type { AtomicGuestMemory } from "../../memory/guest-atomics";
import { read32, write32 } from "../../memory/guest-memory";
import { osAtomicImports, spinLockTry, spinLockUnlock } from "./os-atomics";

const SPAN = 0x10000;
const CELL = 0x100;
const U32 = 0xffff_ffff;

function plainMemory(): AtomicGuestMemory {
  const bytes = new Uint8Array(SPAN);
  return {
    read: (address, size) => bytes.slice(address, address + size),
    write: (address, data) => bytes.set(data, address),
  };
}

function sharedMemory(): AtomicGuestMemory {
  const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
  return new GuestView(memory, 0, SPAN - 1);
}

const memories: readonly (readonly [string, () => AtomicGuestMemory])[] = [
  ["plain", plainMemory],
  ["atomic", sharedMemory],
];

function words(
  memory: AtomicGuestMemory,
): (name: string, ...args: number[]) => number | bigint | undefined {
  const table = osAtomicImports(memory);
  return (name, ...args) => {
    const call = table[name];
    if (!call) throw new Error(`missing ${name}`);
    return call((index) => args[index] ?? 0);
  };
}
const low = (value: bigint): number => Number(value & 0xffff_ffffn);
const high = (value: bigint): number => Number(value >> 32n);

describe.each(memories)("OSAtomic on %s memory", (_name, create) => {
  test("32-bit arithmetic returns the new value, Orig variants the old one", () => {
    const memory = create(),
      call = words(memory);
    write32(memory, CELL, U32);
    expect(call("_OSAtomicAdd32", 2, CELL)).toBe(1);
    expect(call("_OSAtomicIncrement32Barrier", CELL)).toBe(2);
    expect(call("_OSAtomicDecrement32", CELL)).toBe(1);
    write32(memory, CELL, 0b1100);
    expect(call("_OSAtomicOr32", 0b0011, CELL)).toBe(0b1111);
    expect(call("_OSAtomicAnd32Orig", 0b0110, CELL)).toBe(0b1111);
    expect(call("_OSAtomicXor32OrigBarrier", 0b0011, CELL)).toBe(0b0110);
    expect(read32(memory, CELL)).toBe(0b0101);
  });

  test("compare-and-swap reports whether it swapped", () => {
    const memory = create(),
      call = words(memory);
    write32(memory, CELL, 7);
    for (const kind of ["32", "Int", "Long", "Ptr"]) {
      expect(call(`_OSAtomicCompareAndSwap${kind}`, 1, 2, CELL)).toBe(0);
      expect(call(`_OSAtomicCompareAndSwap${kind}Barrier`, 7, 9, CELL)).toBe(1);
      expect(call(`_OSAtomicCompareAndSwap${kind}`, 9, 7, CELL)).toBe(1);
    }
    expect(read32(memory, CELL)).toBe(7);
  });

  test("64-bit operations carry across the word boundary", () => {
    const memory = create(),
      call = words(memory);
    write32(memory, CELL, U32);
    write32(memory, CELL + 4, 0);
    const sum = call("_OSAtomicAdd64", 1, 0, CELL);
    expect(typeof sum === "bigint" && [low(sum), high(sum)]).toEqual([0, 1]);
    const down = call("_OSAtomicDecrement64Barrier", CELL);
    expect(typeof down === "bigint" && [low(down), high(down)]).toEqual([U32, 0]);
    const up = call("_OSAtomicIncrement64", CELL);
    expect(typeof up === "bigint" && up).toBe(0x1_0000_0000n);
    expect(call("_OSAtomicCompareAndSwap64", 0, 0, 5, 6, CELL)).toBe(0);
    expect(call("_OSAtomicCompareAndSwap64Barrier", 0, 1, 5, 6, CELL)).toBe(1);
    expect([read32(memory, CELL), read32(memory, CELL + 4)]).toEqual([5, 6]);
  });

  test("bit operations number bits from the high bit of each byte", () => {
    const memory = create(),
      call = words(memory);
    expect(call("_OSAtomicTestAndSet", 0, CELL)).toBe(0);
    expect(call("_OSAtomicTestAndSetBarrier", 0, CELL)).toBe(1);
    expect(call("_OSAtomicTestAndSet", 15, CELL)).toBe(0);
    expect(call("_OSAtomicTestAndSet", 9, CELL + 1)).toBe(0);
    expect(memory.read(CELL, 4)).toEqual(Uint8Array.of(0x80, 0x01, 0x40, 0));
    expect(call("_OSAtomicTestAndClear", 0, CELL)).toBe(1);
    expect(call("_OSAtomicTestAndClearBarrier", 0, CELL)).toBe(0);
    expect(memory.read(CELL, 4)).toEqual(Uint8Array.of(0, 0x01, 0x40, 0));
  });

  test("the lock-free queue is last in, first out through the link offset", () => {
    const memory = create(),
      call = words(memory),
      list = CELL,
      offset = 4,
      items = [0x200, 0x300, 0x400];
    expect(call("_OSAtomicDequeue", list, offset)).toBe(0);
    for (const item of items) call("_OSAtomicEnqueue", list, item, offset);
    expect(items.map(() => call("_OSAtomicDequeue", list, offset))).toEqual([0x400, 0x300, 0x200]);
    expect(call("_OSAtomicDequeue", list, offset)).toBe(0);
    expect(read32(memory, list + 4)).toBe(items.length * 2);
  });

  test("spin locks are taken once until unlocked", () => {
    const memory = create();
    expect(spinLockTry(memory, CELL)).toBe(true);
    expect(spinLockTry(memory, CELL)).toBe(false);
    spinLockUnlock(memory, CELL);
    expect(spinLockTry(memory, CELL)).toBe(true);
  });
});
