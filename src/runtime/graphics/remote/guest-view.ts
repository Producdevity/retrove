import type { AtomicGuestMemory } from "../../memory/guest-atomics";
import { firstUnmapped, UnmappedAccess } from "../../memory/unmapped-access";

const HEX = 16;
const PAGE = 4096;
const PAGE_SHIFT = 12;
const WORD_BYTES = Int32Array.BYTES_PER_ELEMENT;
const DWORD_BYTES = BigInt64Array.BYTES_PER_ELEMENT;
const BYTE_BITS = 8;

/**
 * Guest memory as an execution worker sees it: guest address A is host byte `arena + A` of the
 * shared Wasm memory. GL calls only touch the buffers their guest passes, so they go without the
 * check for unmapped pages.
 */
export class GuestView implements AtomicGuestMemory {
  readonly #bytes: Uint8Array;
  readonly #view: DataView;
  readonly #words: Int32Array;
  readonly #dwords: BigInt64Array;
  constructor(
    memory: WebAssembly.Memory,
    private readonly arena: number,
    /** Guest span minus one; the span is a power of two. */
    private readonly mask: number,
    /** By page, whether it is mapped; without it unmapped pages read as zeros. */
    private readonly mapped?: Uint8Array,
  ) {
    this.#bytes = new Uint8Array(memory.buffer);
    this.#view = new DataView(memory.buffer);
    this.#words = new Int32Array(memory.buffer);
    this.#dwords = new BigInt64Array(memory.buffer);
  }
  #host(address: number, size: number, kind: "read" | "write" = "write"): number {
    if (this.mapped) this.#check(this.mapped, address, size, kind);
    if (!Number.isInteger(address) || address < 0 || address + size > this.mask + 1)
      throw new RangeError(
        `Guest range 0x${address.toString(HEX)}+${size} is outside guest memory.`,
      );
    return this.arena + address;
  }
  #check(mapped: Uint8Array, address: number, size: number, kind: "read" | "write"): void {
    const here = (at: number): boolean => mapped[at >>> PAGE_SHIFT] === 1,
      end = address + size;
    for (let page = address - (address % PAGE); page < end; page += PAGE)
      if (!here(page)) throw new UnmappedAccess(kind, firstUnmapped(address, size, here));
  }
  read(address: number, size: number): Uint8Array {
    const host = this.#host(address, size, "read");
    return this.#bytes.slice(host, host + size);
  }
  write(address: number, bytes: Uint8Array): void {
    this.#bytes.set(bytes, this.#host(address, bytes.length));
  }
  read32(address: number): number {
    return this.#view.getUint32(this.#host(address, WORD_BYTES, "read"), true);
  }
  /** `Atomics` index of an aligned guest word, so it holds against other guest threads. */
  #word(address: number): number {
    const host = this.#host(address, WORD_BYTES);
    if (host % WORD_BYTES) throw new RangeError("Atomic guest words must be aligned");
    return host / WORD_BYTES;
  }
  compareExchange32(address: number, expected: number, replacement: number): number {
    return (
      Atomics.compareExchange(this.#words, this.#word(address), expected | 0, replacement | 0) >>> 0
    );
  }
  add32(address: number, delta: number): number {
    return Atomics.add(this.#words, this.#word(address), delta | 0) >>> 0;
  }
  store32(address: number, value: number): void {
    Atomics.store(this.#words, this.#word(address), value | 0);
  }
  compareExchange64(address: number, expected: bigint, replacement: bigint): bigint {
    const host = this.#host(address, DWORD_BYTES);
    if (host % DWORD_BYTES) throw new RangeError("Atomic guest doublewords must be aligned");
    return BigInt.asUintN(
      DWORD_BYTES * BYTE_BITS,
      Atomics.compareExchange(this.#dwords, host / DWORD_BYTES, expected, replacement),
    );
  }
}
