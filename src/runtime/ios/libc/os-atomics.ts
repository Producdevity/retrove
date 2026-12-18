import {
  compareExchange32,
  compareExchange64,
  store32,
  update32,
  type AtomicGuestMemory,
} from "../../memory/guest-atomics";
import { read32, write32 } from "../../memory/guest-memory";
import type { Argument } from "./pure-math";

/** libkern/OSAtomic.h entry points: words in r0..r3, 64-bit values in even register pairs. */
export type OsAtomicImport = (a: Argument) => number | bigint | undefined;

const WORD_BITS = 32n;
const ONE = 1n;
const DWORD_BITS = 64;
const WORD_BYTES = 4;
const BYTE_BITS = 8;
const BYTE_ALIGNMENT = 3;
const HIGH_BIT_OF_BYTE = 0x80;
const BIT_INDEX_MASK = 7;
const BYTE_INDEX_SHIFT = 3;
const SPIN_LOCKED = 1;
/** OSQueueHead: top of stack, then a generation count that defeats ABA. */
const QueueHead = { Top: 0, Generation: WORD_BYTES } as const;
/** Argument word indexes; 64-bit values start on even words. */
const Arg = { Second: 1, Third: 2, Fifth: 4 } as const;
const BARRIER = ["", "Barrier"] as const;

const wide = (a: Argument, index: number): bigint =>
  BigInt(a(index) >>> 0) | (BigInt(a(index + 1) >>> 0) << WORD_BITS);
const unsigned64 = (value: bigint): bigint => BigInt.asUintN(DWORD_BITS, value);

function bitOperation(
  memory: AtomicGuestMemory,
  a: Argument,
  change: (word: number, mask: number) => number,
): number {
  const bit = a(0),
    byte = a(1) + (bit >>> BYTE_INDEX_SHIFT),
    shift = (byte & BYTE_ALIGNMENT) * BYTE_BITS,
    mask = (HIGH_BIT_OF_BYTE >>> (bit & BIT_INDEX_MASK)) << shift;
  const { old } = update32(memory, byte & ~BYTE_ALIGNMENT, (word) => change(word, mask));
  return Number((old & mask) !== 0);
}

function update64(
  memory: AtomicGuestMemory,
  address: number,
  change: (old: bigint) => bigint,
): bigint {
  for (;;) {
    const old =
      BigInt(read32(memory, address)) | (BigInt(read32(memory, address + WORD_BYTES)) << WORD_BITS);
    const next = unsigned64(change(old));
    if (compareExchange64(memory, address, old, next) === old) return next;
  }
}

function queue(memory: AtomicGuestMemory): Record<string, OsAtomicImport> {
  const pair = (top: number, generation: number): bigint =>
    BigInt(top >>> 0) | (BigInt((generation + 1) >>> 0) << WORD_BITS);
  return {
    _OSAtomicEnqueue: (a) => {
      const list = a(0),
        item = a(Arg.Second),
        offset = a(Arg.Third);
      for (;;) {
        const top = read32(memory, list + QueueHead.Top),
          generation = read32(memory, list + QueueHead.Generation);
        write32(memory, item + offset, top);
        const old = BigInt(top) | (BigInt(generation) << WORD_BITS);
        if (compareExchange64(memory, list, old, pair(item, generation)) === old) return;
      }
    },
    _OSAtomicDequeue: (a) => {
      const list = a(0),
        offset = a(Arg.Second);
      for (;;) {
        const top = read32(memory, list + QueueHead.Top),
          generation = read32(memory, list + QueueHead.Generation);
        if (!top) return 0;
        const next = read32(memory, top + offset),
          old = BigInt(top) | (BigInt(generation) << WORD_BITS);
        if (compareExchange64(memory, list, old, pair(next, generation)) === old) return top;
      }
    },
  };
}

/** Every OSAtomic function over guest memory; the same code answers on the main thread and workers. */
export function osAtomicImports(memory: AtomicGuestMemory): Record<string, OsAtomicImport> {
  const table: Record<string, OsAtomicImport> = {
    _OSMemoryBarrier: () => undefined,
    ...queue(memory),
  };
  const word = (
    name: string,
    run: (a: Argument) => { old: number; next: number },
    result: "old" | "next",
  ): void => {
    for (const suffix of BARRIER) table[`_OSAtomic${name}${suffix}`] = (a) => run(a)[result];
  };
  const operation = (name: string, change: (old: number, operand: number) => number): void => {
    for (const result of ["", "Orig"] as const)
      word(
        `${name}32${result}`,
        (a) => update32(memory, a(1), (old) => change(old, a(0))),
        result ? "old" : "next",
      );
  };
  operation("Add", (old, delta) => old + delta);
  operation("And", (old, mask) => old & mask);
  operation("Or", (old, mask) => old | mask);
  operation("Xor", (old, mask) => old ^ mask);
  word("Increment32", (a) => update32(memory, a(0), (old) => old + 1), "next");
  word("Decrement32", (a) => update32(memory, a(0), (old) => old - 1), "next");
  const wideResult = (name: string, run: (a: Argument) => bigint): void => {
    for (const suffix of BARRIER) table[`_OSAtomic${name}${suffix}`] = run;
  };
  wideResult("Add64", (a) => update64(memory, a(Arg.Third), (old) => old + wide(a, 0)));
  wideResult("Increment64", (a) => update64(memory, a(0), (old) => old + ONE));
  wideResult("Decrement64", (a) => update64(memory, a(0), (old) => old - ONE));
  const swap =
    (pointer: number) =>
    (a: Argument): number =>
      Number(compareExchange32(memory, a(pointer), a(0), a(Arg.Second)) === a(0) >>> 0);
  for (const kind of ["32", "Int", "Long", "Ptr"])
    for (const suffix of BARRIER)
      table[`_OSAtomicCompareAndSwap${kind}${suffix}`] = swap(Arg.Third);
  for (const suffix of BARRIER) {
    table[`_OSAtomicCompareAndSwap64${suffix}`] = (a) =>
      Number(
        compareExchange64(memory, a(Arg.Fifth), wide(a, 0), wide(a, Arg.Third)) === wide(a, 0),
      );
    table[`_OSAtomicTestAndSet${suffix}`] = (a) => bitOperation(memory, a, (w, mask) => w | mask);
    table[`_OSAtomicTestAndClear${suffix}`] = (a) =>
      bitOperation(memory, a, (w, mask) => w & ~mask);
  }
  return table;
}

/** Takes the lock when free; spinlocks are words, 0 meaning unlocked. */
export function spinLockTry(memory: AtomicGuestMemory, address: number): boolean {
  return compareExchange32(memory, address, 0, SPIN_LOCKED) === 0;
}

export function spinLockUnlock(memory: AtomicGuestMemory, address: number): void {
  store32(memory, address, 0);
}
