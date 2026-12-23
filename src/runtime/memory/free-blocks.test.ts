import { describe, expect, test } from "vite-plus/test";
import { FreeBlocks } from "./free-blocks";
import { GuestLayout } from "./guest-layout";
import { Heap, SMALL_BLOCK_LIMIT } from "./guest-memory";

const Granule = 16,
  Base = GuestLayout.HeapBase;

/** Numbers below `n` from a seed, so a failure can be run again. */
function random(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % n;
  };
}
interface Block {
  readonly address: number;
  readonly size: number;
}
/** The same blocks in a list by address, searched from the lowest. */
class ListedBlocks {
  blocks: Block[] = [];
  add(address: number, size: number): void {
    const sorted = [...this.blocks, { address, size }].sort((a, b) => a.address - b.address);
    this.blocks = [];
    for (const block of sorted) {
      const last = this.blocks.at(-1);
      if (last && last.address + last.size === block.address)
        this.blocks.splice(-1, 1, { address: last.address, size: last.size + block.size });
      else this.blocks.push(block);
    }
  }
  take(size: number, alignment: number): number {
    for (const block of this.blocks) {
      const start = Math.ceil(block.address / alignment) * alignment,
        end = block.address + block.size;
      if (start + size > end) continue;
      this.blocks = this.blocks.filter((each) => each !== block);
      if (start > block.address) this.add(block.address, start - block.address);
      if (start + size < end) this.add(start + size, end - start - size);
      return start;
    }
    return 0;
  }
}

describe("free blocks", () => {
  test.each([
    { seed: 1, span: 200, longest: 4 },
    { seed: 2, span: 3000, longest: 12 },
    { seed: 3, span: 3000, longest: 200 },
  ])("answer as a list searched from the lowest address: %o", ({ seed, span, longest }) => {
    const below = random(seed),
      tree = new FreeBlocks(),
      list = new ListedBlocks(),
      used: Block[] = [];
    tree.add(Base, span * Granule);
    list.add(Base, span * Granule);
    for (let step = 0; step < 6000; step++) {
      // Fills and empties in turn, to pass through few blocks, many and one.
      const filling = below(100) < (step % 2000 < 1000 ? 65 : 35);
      if (filling) {
        const size = Granule * (1 + below(longest)),
          alignment = Granule << (below(4) ? 0 : below(6)),
          address = tree.take(size, alignment);
        expect(address).toBe(list.take(size, alignment));
        if (address) used.push({ address, size });
      } else {
        const [block] = used.splice(below(used.length), 1);
        if (block) tree.add(block.address, block.size);
        if (block) list.add(block.address, block.size);
      }
      expect(tree.count).toBe(list.blocks.length);
    }
    for (const { address, size } of used) tree.add(address, size);
    expect(tree.count).toBe(1);
    expect(tree.take(span * Granule, Granule)).toBe(Base);
    expect(tree.count).toBe(0);
  });
});

describe("the heap", () => {
  const heapOf = () =>
    new Heap({
      read: (_, size) => new Uint8Array(size),
      write: () => undefined,
      map: () => undefined,
    });
  test("never hands out memory in use, and fills holes before it grows", () => {
    const heap = heapOf(),
      below = random(4),
      /** Which granules are in use. */
      owned = new Uint8Array(1 << 20),
      blocks: Block[] = [];
    let most = 0,
      used = 0;
    for (let step = 0; step < 20_000; step++) {
      if (below(100) < (step < 4000 ? 80 : 50) || !blocks.length) {
        const size = SMALL_BLOCK_LIMIT + Granule * (1 + below(120)),
          address = heap.alloc(size);
        const first = (address - Base) / Granule,
          after = first + size / Granule;
        expect(owned.subarray(first, after)).toHaveLength(size / Granule);
        expect(owned.subarray(first, after).includes(1)).toBe(false);
        owned.fill(1, first, after);
        blocks.push({ address, size });
        used += size;
        most = Math.max(most, used);
      } else {
        const [block] = blocks.splice(below(blocks.length), 1);
        if (!block) continue;
        heap.free(block.address);
        const first = (block.address - Base) / Granule;
        owned.fill(0, first, first + block.size / Granule);
        used -= block.size;
      }
    }
    expect(heap.next - Base).toBeLessThan(most * 1.25);
    for (const { address } of blocks) heap.free(address);
    const { next } = heap;
    expect(heap.alloc(next - Base)).toBe(Base);
    expect(heap.next).toBe(next);
  });
  test("takes blocks from among many holes, each the lowest that fits", () => {
    const heap = heapOf(),
      holes = 20_000,
      blocks = Array.from({ length: 2 * holes }, () => heap.alloc(512)),
      { next } = heap;
    for (let index = 0; index < blocks.length; index += 2) heap.free(blocks[index] ?? 0);
    expect(heap.alloc(1024)).toBe(next);
    for (let index = 0; index < blocks.length; index += 2)
      expect(heap.alloc(512)).toBe(blocks[index]);
    expect(heap.next).toBe(next + 1024);
  });
});
