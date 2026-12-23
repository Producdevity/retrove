const INITIAL_SLOT_BITS = 10;
/** Keys take up to half the slots, so a search ends after a slot or two. */
const SLOTS_PER_KEY = 2;
const WORD_BITS = 32;
/** 2^32 divided by the golden ratio: spreads evenly spaced addresses over the slots. */
const HASH_MULTIPLIER = 0x9e3779b1;

/**
 * Block address to block size. A Map keeps the places of deleted keys until it copies every entry
 * to a new table, which freeing and allocating again among many live blocks forces over and over.
 * Here a deletion closes its gap at once, so no call depends on the number of blocks, but for the
 * doubling as they grow. Address 0 stands for an empty slot.
 */
export class LiveBlocks {
  #bits = INITIAL_SLOT_BITS;
  #addresses = new Uint32Array(1 << INITIAL_SLOT_BITS);
  #sizes = new Uint32Array(1 << INITIAL_SLOT_BITS);
  #count = 0;
  get size(): number {
    return this.#count;
  }
  /** Where the search for an address starts. */
  #home(address: number): number {
    return Math.imul(address, HASH_MULTIPLIER) >>> (WORD_BITS - this.#bits);
  }
  /** The slot that holds the address, or the empty one it belongs in. */
  #slot(address: number): number {
    const addresses = this.#addresses,
      mask = addresses.length - 1;
    let slot = this.#home(address);
    for (;;) {
      const held = addresses[slot];
      if (held === address || held === 0) return slot;
      slot = (slot + 1) & mask;
    }
  }
  get(address: number): number | undefined {
    const slot = this.#slot(address);
    return address && this.#addresses[slot] === address ? this.#sizes[slot] : undefined;
  }
  has(address: number): boolean {
    return this.get(address) !== undefined;
  }
  set(address: number, size: number): void {
    if (!address) throw new RangeError("No block is at address 0.");
    let slot = this.#slot(address);
    if (this.#addresses[slot] === 0) {
      if ((this.#count + 1) * SLOTS_PER_KEY > this.#addresses.length) {
        this.#grow();
        slot = this.#slot(address);
      }
      this.#count++;
      this.#addresses[slot] = address;
    }
    this.#sizes[slot] = size;
  }
  /** Whether the address was there. */
  delete(address: number): boolean {
    let gap = this.#slot(address);
    const addresses = this.#addresses,
      sizes = this.#sizes,
      mask = addresses.length - 1;
    if (!address || addresses[gap] !== address) return false;
    this.#count--;
    for (let slot = (gap + 1) & mask; ; slot = (slot + 1) & mask) {
      const held = addresses[slot] ?? 0;
      if (!held) break;
      // An entry whose search starts behind the gap would not be found across it.
      if (((slot - this.#home(held)) & mask) < ((slot - gap) & mask)) continue;
      addresses[gap] = held;
      sizes[gap] = sizes[slot] ?? 0;
      gap = slot;
    }
    addresses[gap] = 0;
    return true;
  }
  /** Each block's address and size, in no order. */
  *[Symbol.iterator](): Generator<readonly [number, number]> {
    for (const [slot, address] of this.#addresses.entries())
      if (address) yield [address, this.#sizes[slot] ?? 0];
  }
  #grow(): void {
    const addresses = this.#addresses,
      sizes = this.#sizes;
    this.#bits++;
    this.#addresses = new Uint32Array(1 << this.#bits);
    this.#sizes = new Uint32Array(1 << this.#bits);
    for (let from = 0; from < addresses.length; from++) {
      const address = addresses[from];
      if (!address) continue;
      const slot = this.#slot(address);
      this.#addresses[slot] = address;
      this.#sizes[slot] = sizes[from] ?? 0;
    }
  }
}
