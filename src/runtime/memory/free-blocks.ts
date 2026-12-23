const INITIAL_NODES = 64,
  GROWTH = 2;
/** Stands for no block; its size and largest size stay 0. */
const NONE = 0;
/** The mixing steps of MurmurHash3, which spread node numbers evenly over 32 bits. */
const Mix = { First: 0x85ebca6b, Second: 0xc2b2ae35, Wide: 16, Narrow: 13 } as const;

/** Orders the nodes from the root down as if at random, which keeps the tree shallow. */
function rank(node: number): number {
  let mixed = Math.imul(node ^ (node >>> Mix.Wide), Mix.First);
  mixed = Math.imul(mixed ^ (mixed >>> Mix.Narrow), Mix.Second);
  return (mixed ^ (mixed >>> Mix.Wide)) >>> 0;
}
function doubled(words: Uint32Array<ArrayBuffer>): Uint32Array<ArrayBuffer> {
  const larger = new Uint32Array(words.length * GROWTH);
  larger.set(words);
  return larger;
}

/**
 * The free blocks of a heap, no two of them adjacent. A treap by address, whose nodes know the
 * largest block below them: the first block that fits and the neighbours of a freed one are found
 * without a look at the others. Five words per block.
 */
export class FreeBlocks {
  #address = new Uint32Array(INITIAL_NODES);
  #size = new Uint32Array(INITIAL_NODES);
  /** The largest size in the node's subtree. */
  #largest = new Uint32Array(INITIAL_NODES);
  #left = new Uint32Array(INITIAL_NODES);
  #right = new Uint32Array(INITIAL_NODES);
  #root = NONE;
  /** Nodes given back, linked through `#left`, and the first that was never used. */
  #spare = NONE;
  #next = NONE + 1;
  #count = 0;
  /** The parts of the subtree last split. */
  #below = NONE;
  #above = NONE;
  get count(): number {
    return this.#count;
  }
  /** Adds a block and joins it with the free ones it touches. */
  add(address: number, size: number): void {
    const end = address + size;
    let before = NONE,
      after = NONE;
    for (let node = this.#root; node;)
      if (this.#at(node) < address) {
        before = node;
        node = this.#right[node] ?? NONE;
      } else {
        after = node;
        node = this.#left[node] ?? NONE;
      }
    const joinsBefore = before && this.#at(before) + this.#sizeOf(before) === address,
      joinsAfter = after && this.#at(after) === end;
    if (joinsBefore) {
      const joined = joinsAfter ? this.#sizeOf(after) : 0;
      if (joinsAfter) this.#delete(after);
      this.#resize(before, this.#at(before), this.#sizeOf(before) + size + joined);
    } else if (joinsAfter) this.#resize(after, address, size + this.#sizeOf(after));
    else this.#insert(address, size);
  }
  /** Takes `size` bytes from the lowest block that holds them at `alignment`; 0 when none does. */
  take(size: number, alignment: number): number {
    const node = this.#fit(this.#root, size, alignment);
    if (!node) return 0;
    const start = this.#at(node),
      end = start + this.#sizeOf(node),
      address = aligned(start, alignment),
      rest = end - address - size;
    if (address > start) {
      this.#resize(node, start, address - start);
      if (rest) this.#insert(address + size, rest);
    } else if (rest) this.#resize(node, address + size, rest);
    else this.#delete(node);
    return address;
  }
  #at(node: number): number {
    return this.#address[node] ?? 0;
  }
  #sizeOf(node: number): number {
    return this.#size[node] ?? 0;
  }
  #fit(node: number, size: number, alignment: number): number {
    if ((this.#largest[node] ?? 0) < size) return NONE;
    const lower = this.#fit(this.#left[node] ?? NONE, size, alignment);
    if (lower) return lower;
    const start = this.#at(node);
    if (aligned(start, alignment) + size <= start + this.#sizeOf(node)) return node;
    return this.#fit(this.#right[node] ?? NONE, size, alignment);
  }
  /** Notes the largest size below a node after a change there. */
  #update(node: number): void {
    const left = this.#largest[this.#left[node] ?? NONE] ?? 0,
      right = this.#largest[this.#right[node] ?? NONE] ?? 0;
    this.#largest[node] = Math.max(this.#sizeOf(node), left, right);
  }
  /** Moves or resizes a block in the gap between its neighbours. */
  #resize(node: number, address: number, size: number): void {
    this.#address[node] = address;
    this.#size[node] = size;
    this.#updateDown(this.#root, address);
  }
  #updateDown(node: number, address: number): void {
    const at = this.#at(node);
    if (address !== at)
      this.#updateDown((address < at ? this.#left[node] : this.#right[node]) ?? NONE, address);
    this.#update(node);
  }
  #insert(address: number, size: number): void {
    const node = this.#spare || this.#next++;
    if (node === this.#spare) this.#spare = this.#left[node] ?? NONE;
    if (node === this.#address.length) this.#grow();
    this.#address[node] = address;
    this.#size[node] = size;
    this.#root = this.#insertBelow(this.#root, node);
    this.#count++;
  }
  /** Puts `added` into the subtree of `node`; returns its root. */
  #insertBelow(node: number, added: number): number {
    if (!node || rank(added) > rank(node)) {
      this.#split(node, this.#at(added));
      this.#left[added] = this.#below;
      this.#right[added] = this.#above;
      this.#update(added);
      return added;
    }
    if (this.#at(added) < this.#at(node))
      this.#left[node] = this.#insertBelow(this.#left[node] ?? NONE, added);
    else this.#right[node] = this.#insertBelow(this.#right[node] ?? NONE, added);
    this.#update(node);
    return node;
  }
  #split(node: number, address: number): void {
    if (!node) {
      this.#below = this.#above = NONE;
      return;
    }
    if (this.#at(node) < address) {
      this.#split(this.#right[node] ?? NONE, address);
      this.#right[node] = this.#below;
      this.#below = node;
    } else {
      this.#split(this.#left[node] ?? NONE, address);
      this.#left[node] = this.#above;
      this.#above = node;
    }
    this.#update(node);
  }
  #delete(node: number): void {
    this.#root = this.#deleteBelow(this.#root, node);
    this.#size[node] = this.#largest[node] = 0;
    this.#left[node] = this.#spare;
    this.#spare = node;
    this.#count--;
  }
  #deleteBelow(node: number, gone: number): number {
    if (node === gone) return this.#join(this.#left[node] ?? NONE, this.#right[node] ?? NONE);
    if (this.#at(gone) < this.#at(node))
      this.#left[node] = this.#deleteBelow(this.#left[node] ?? NONE, gone);
    else this.#right[node] = this.#deleteBelow(this.#right[node] ?? NONE, gone);
    this.#update(node);
    return node;
  }
  /** Joins two trees, all of `left` below `right`; returns the root. */
  #join(left: number, right: number): number {
    if (!left || !right) return left || right;
    if (rank(left) > rank(right)) {
      this.#right[left] = this.#join(this.#right[left] ?? NONE, right);
      this.#update(left);
      return left;
    }
    this.#left[right] = this.#join(left, this.#left[right] ?? NONE);
    this.#update(right);
    return right;
  }
  #grow(): void {
    this.#address = doubled(this.#address);
    this.#size = doubled(this.#size);
    this.#largest = doubled(this.#largest);
    this.#left = doubled(this.#left);
    this.#right = doubled(this.#right);
  }
}
const aligned = (address: number, alignment: number): number =>
  Math.ceil(address / alignment) * alignment;
