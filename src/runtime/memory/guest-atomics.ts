import { read32, write32, type GuestMemory } from "./guest-memory";

const WORD_ALIGNMENT = 3;
const DWORD_ALIGNMENT = 7;
const WORD_BYTES = 4;
const DWORD_BITS = 64;
const WORD_BITS = 32n;
const WORD_MASK = 0xffff_ffffn;

/**
 * CPUs over a shared memory update guest words with `Atomics`, so host functions stay atomic
 * against translated code on other threads. Interpreters without them run one thread at a time.
 */
export interface AtomicGuestMemory extends GuestMemory {
  compareExchange32?(address: number, expected: number, replacement: number): number;
  add32?(address: number, delta: number): number;
  store32?(address: number, value: number): void;
  compareExchange64?(address: number, expected: bigint, replacement: bigint): bigint;
}
const aligned = (address: number): boolean => (address & WORD_ALIGNMENT) === 0;

/** Stores `replacement` when the word equals `expected`; returns the previous word. */
export function compareExchange32(
  cpu: AtomicGuestMemory,
  address: number,
  expected: number,
  replacement: number,
): number {
  if (cpu.compareExchange32 && aligned(address))
    return cpu.compareExchange32(address, expected, replacement);
  const old = read32(cpu, address);
  if (old === expected >>> 0) write32(cpu, address, replacement);
  return old;
}

/** Adds to the word and returns the new value (OSAtomicAdd32 semantics). */
export function add32(cpu: AtomicGuestMemory, address: number, delta: number): number {
  if (cpu.add32 && aligned(address)) return (cpu.add32(address, delta) + delta) >>> 0;
  const value = (read32(cpu, address) + delta) >>> 0;
  write32(cpu, address, value);
  return value;
}

/** Publishes a word after the writes before it, for values other threads poll without a lock. */
export function store32(cpu: AtomicGuestMemory, address: number, value: number): void {
  if (cpu.store32 && aligned(address)) cpu.store32(address, value);
  else write32(cpu, address, value);
}

/** Stores `replacement` when the doubleword equals `expected`; returns the previous doubleword. */
export function compareExchange64(
  cpu: AtomicGuestMemory,
  address: number,
  expected: bigint,
  replacement: bigint,
): bigint {
  const wanted = BigInt.asUintN(DWORD_BITS, expected);
  if (cpu.compareExchange64 && !(address & DWORD_ALIGNMENT))
    return cpu.compareExchange64(address, wanted, replacement);
  const low = BigInt(read32(cpu, address)),
    high = BigInt(read32(cpu, address + WORD_BYTES));
  const old = low | (high << WORD_BITS);
  if (old === wanted) {
    write32(cpu, address, Number(replacement & WORD_MASK));
    write32(cpu, address + WORD_BYTES, Number((replacement >> WORD_BITS) & WORD_MASK));
  }
  return old;
}

/** Atomically replaces the word with `change(old)`; returns the old and new words. */
export function update32(
  cpu: AtomicGuestMemory,
  address: number,
  change: (old: number) => number,
): { readonly old: number; readonly next: number } {
  for (;;) {
    const old = read32(cpu, address),
      next = change(old) >>> 0;
    if (compareExchange32(cpu, address, old, next) === old) return { old, next };
  }
}
