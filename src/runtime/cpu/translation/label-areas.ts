import type { ArenaRegion } from "./layout";

const CROWDED_DIVISOR = 2;
/** Blocks come in powers of two from this size up, so a freed block fits later modules. */
const SMALLEST_BLOCK = 64;

const blockSize = (bytes: number): number =>
  Math.max(SMALLEST_BLOCK, 1 << Math.ceil(Math.log2(Math.max(1, bytes))));

/**
 * Hands out each module's label block from the arena's label area. A block is never shared, and
 * is reused only after its module was dropped while none of its code was on the stack, because a
 * function stays reachable in every module that contains it.
 */
export class LabelAreas {
  #next: number;
  #resets = 0;
  readonly #free = new Map<number, number[]>();
  constructor(
    private readonly arena: number,
    private readonly region: ArenaRegion,
  ) {
    this.#next = region.labels;
  }
  /** Host address of a block of at least `bytes`, or undefined when the area is full. */
  allocate(bytes: number): number | undefined {
    const size = blockSize(bytes),
      reused = this.#free.get(size)?.pop();
    if (reused !== undefined) return reused;
    if (this.#next + size > this.region.bytes) return undefined;
    const block = this.arena + this.#next;
    this.#next += size;
    return block;
  }
  /** Returns the block of a dropped module that asked for `bytes`. */
  free(block: number, bytes: number): void {
    const size = blockSize(bytes),
      blocks = this.#free.get(size) ?? [];
    blocks.push(block);
    this.#free.set(size, blocks);
  }
  /** Over half the area was handed out, so the next batch should start from a flush. */
  get crowded(): boolean {
    const used = this.#next - this.region.labels;
    return used > (this.region.bytes - this.region.labels) / CROWDED_DIVISOR;
  }
  /** Counts resets: a block handed out before the last one may belong to another module now. */
  get resets(): number {
    return this.#resets;
  }
  /** Every module was dropped, so no block is referenced any more. */
  reset(): void {
    this.#resets++;
    this.#next = this.region.labels;
    this.#free.clear();
  }
}
