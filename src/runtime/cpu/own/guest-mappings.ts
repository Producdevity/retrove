import { firstUnmapped, UnmappedAccess } from "../../memory/unmapped-access";
import type { TranslatedTier } from "../translation/tier";

const PAGE_BYTES = 4096;
const ADDRESS_SPACE = 0x1_0000_0000;
const EXECUTE = 4;
const ALL_PERMISSIONS = 7;
const WORD_BYTES = 4;
const WORD_ALIGNMENT = WORD_BYTES - 1;
const DWORD_BYTES = 8;
const LAST_WORD = ADDRESS_SPACE - WORD_BYTES;
const BYTE_BITS = 8;
const DWORD_ALIGNMENT = DWORD_BYTES - 1;
/** Guest memory changed and read in place, without buffers in between; each faults as a copy would. */
export interface GuestInPlace {
  write32(address: number, value: number): void;
  fill(address: number, value: number, size: number): void;
  move(target: number, source: number, size: number): void;
  stringLength(address: number, limit: number): number;
  peek(address: number, size: number): Uint8Array;
}
/** Atomic guest word operations; values are unsigned 32-bit and `old` values are returned. */
export interface GuestAtomics extends GuestInPlace {
  compareExchange32(address: number, expected: number, replacement: number): number;
  add32(address: number, delta: number): number;
  store32(address: number, value: number): void;
  compareExchange64(address: number, expected: bigint, replacement: bigint): bigint;
}

/** Validates a guest address and the range after it; returns the address. */
export function guestRange(address: number, size: number, aligned = false): number {
  if (!Number.isInteger(address) || address < 0 || address >= ADDRESS_SPACE)
    throw new RangeError("address must be an unsigned 32-bit integer");
  if (!Number.isSafeInteger(size) || size < 0 || address + size > ADDRESS_SPACE)
    throw new RangeError("Invalid guest address range");
  if (aligned && (!size || address % PAGE_BYTES || size % PAGE_BYTES))
    throw new RangeError("Guest mappings require nonempty 4 KiB-aligned ranges");
  return address;
}

/**
 * Guest mappings straight in the translated tier's arena. Writes to pages that may hold code drop
 * their translations; data pages skip that check.
 */
export class GuestMappings implements GuestAtomics {
  mappedBytes = 0;
  mappedPeak = 0;
  readonly #dataPages = new Uint8Array(ADDRESS_SPACE / PAGE_BYTES);
  constructor(private readonly tier: TranslatedTier) {}
  /** Wasm memory that holds data: reserved arena pages count only once mapped. */
  get committedBytes(): number {
    const pages = this.tier.pages;
    return pages.bytes.byteLength - (pages.region.bytes - this.mappedPeak);
  }
  #mark(address: number, size: number, permissions: number): void {
    this.#dataPages.fill(
      permissions & EXECUTE ? 0 : 1,
      address / PAGE_BYTES,
      Math.ceil((address + size) / PAGE_BYTES),
    );
  }
  /** Drops the translations of written bytes, unless their pages hold only data. */
  #written(address: number, size: number): void {
    const end = Math.ceil((address + size) / PAGE_BYTES);
    let dataOnly = size > 0;
    for (let page = Math.floor(address / PAGE_BYTES); dataOnly && page < end; page++)
      dataOnly = this.#dataPages[page] === 1;
    if (!dataOnly) this.tier.invalidate(address, size);
  }
  /** The host address of a guest range that is mapped as a whole. */
  #range(kind: "read" | "write", address: number, size: number): number {
    if (!Number.isSafeInteger(address) || !Number.isSafeInteger(size) || size < 0)
      throw new RangeError("Invalid guest address range");
    const { pages } = this.tier,
      host = address + size > ADDRESS_SPACE ? -1 : pages.range(address, size);
    if (host < 0)
      throw new UnmappedAccess(
        kind,
        firstUnmapped(address, size, (at) => pages.mapped(at)),
      );
    return host;
  }
  #readable(address: number, size: number): number {
    return this.#range("read", address, size);
  }
  #writable(address: number, size: number): number {
    return this.#range("write", address, size);
  }
  map(address: number, size: number, permissions = ALL_PERMISSIONS): void {
    guestRange(address, size, true);
    this.tier.pages.map(address, size);
    this.#mark(address, size, permissions);
    this.mappedBytes += size;
    this.mappedPeak = Math.max(this.mappedPeak, this.mappedBytes);
  }
  unmap(address: number, size: number): void {
    guestRange(address, size, true);
    this.tier.invalidate(address, size);
    this.tier.pages.unmap(address, size);
    this.#mark(address, size, EXECUTE);
    this.mappedBytes -= size;
  }
  protect(address: number, size: number, permissions: number): void {
    guestRange(address, size, true);
    this.#mark(address, size, permissions);
  }
  write(address: number, bytes: Uint8Array): void {
    this.tier.pages.bytes.set(bytes, this.#writable(address, bytes.length));
    this.#written(address, bytes.length);
  }
  read(address: number, length: number): Uint8Array {
    const host = this.#readable(address, length);
    return this.tier.pages.bytes.slice(host, host + length);
  }
  /** Guest bytes to read before anything else runs: a view of guest memory, or a copy of shared memory. */
  peek(address: number, size: number): Uint8Array {
    if (this.tier.pages.shared) return this.read(address, size);
    const host = this.#readable(address, size);
    return this.tier.pages.bytes.subarray(host, host + size);
  }
  read32(address: number): number {
    const word = this.tier.pages.word(address);
    return word === undefined || address > LAST_WORD ? this.#unreadable(address) : word >>> 0;
  }
  /** Kept out of `read32`, which must stay small. */
  #unreadable(address: number): never {
    this.#readable(address, WORD_BYTES);
    throw new UnmappedAccess("read", address >>> 0);
  }
  write32(address: number, value: number): void {
    this.tier.pages.view.setUint32(this.#writable(address, WORD_BYTES), value, true);
    this.#written(address, WORD_BYTES);
  }
  fill(address: number, value: number, size: number): void {
    const host = this.#writable(address, size);
    this.tier.pages.bytes.fill(value, host, host + size);
    this.#written(address, size);
  }
  /** Copies between ranges that may overlap. */
  move(target: number, source: number, size: number): void {
    const from = this.#readable(source, size),
      to = this.#writable(target, size);
    this.tier.pages.bytes.copyWithin(to, from, from + size);
    this.#written(target, size);
  }
  /** Bytes before the first NUL, or -1 without one in `limit` bytes; reads no page past the NUL. */
  stringLength(address: number, limit: number): number {
    const { bytes } = this.tier.pages;
    for (let length = 0; length < limit;) {
      const at = address + length,
        size = Math.min(PAGE_BYTES - (at % PAGE_BYTES), limit - length),
        host = this.#readable(at, size);
      for (let index = 0; index < size; index++)
        if (bytes[host + index] === 0) return length + index;
      length += size;
    }
    return -1;
  }
  /** Host address of an aligned guest word, for an `Atomics` operation that holds against other threads. */
  #atomic(address: number): number {
    if (address & WORD_ALIGNMENT) throw new RangeError("Atomic guest words must be aligned");
    return this.#writable(address, WORD_BYTES) / WORD_BYTES;
  }
  compareExchange32(address: number, expected: number, replacement: number): number {
    const index = this.#atomic(address),
      { words } = this.tier.pages,
      old = Atomics.compareExchange(words, index, expected | 0, replacement | 0);
    this.#written(address, WORD_BYTES);
    return old >>> 0;
  }
  add32(address: number, delta: number): number {
    const index = this.#atomic(address),
      old = Atomics.add(this.tier.pages.words, index, delta | 0);
    this.#written(address, WORD_BYTES);
    return old >>> 0;
  }
  store32(address: number, value: number): void {
    Atomics.store(this.tier.pages.words, this.#atomic(address), value | 0);
    this.#written(address, WORD_BYTES);
  }
  compareExchange64(address: number, expected: bigint, replacement: bigint): bigint {
    if (address & DWORD_ALIGNMENT) throw new RangeError("Atomic guest doublewords must be aligned");
    const host = this.#writable(address, DWORD_BYTES);
    const old = Atomics.compareExchange(
      this.tier.pages.dwords,
      host / DWORD_BYTES,
      expected,
      replacement,
    );
    this.#written(address, DWORD_BYTES);
    return BigInt.asUintN(DWORD_BYTES * BYTE_BITS, old);
  }
}
