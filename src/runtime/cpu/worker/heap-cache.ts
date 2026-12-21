import { blockSize, HEAP_ALIGNMENT, SMALL_BLOCK_LIMIT } from "../../memory/guest-memory";

const WORD_BYTES = 4;
/** One ring per small block size: 16, 32, ... 256 bytes. */
export const SIZE_CLASSES = SMALL_BLOCK_LIMIT / HEAP_ALIGNMENT;
/** Blocks one size class can hold ready for its worker; a power of two. */
export const CLASS_CAPACITY = 64;
/** Frees a worker can queue before it forwards one; a power of two. */
export const FREE_CAPACITY = 256;
/** A size class down to this many blocks asks the main thread to top it up. */
const LOW_WATER = 4;
const CLASS_MASK = CLASS_CAPACITY - 1;
const FREE_MASK = FREE_CAPACITY - 1;
const HALF = 2;
const ClassWord = { Head: 0, Tail: 1, Misses: 2 } as const;
const CLASS_WORDS = 3;
const FREE_HEAD = SIZE_CLASSES * CLASS_WORDS;
const FREE_TAIL = FREE_HEAD + 1;
const CLASS_SLOTS = FREE_TAIL + 1;
const FREE_SLOTS = CLASS_SLOTS + SIZE_CLASSES * CLASS_CAPACITY;
const TOTAL_WORDS = FREE_SLOTS + FREE_CAPACITY;

/** The heap's size class for a request, or -1 when blocks of that size are never cached. */
export function sizeClass(bytes: number): number {
  return bytes > SMALL_BLOCK_LIMIT ? -1 : blockSize(bytes) / HEAP_ALIGNMENT - 1;
}
const classSize = (index: number): number => (index + 1) * HEAP_ALIGNMENT;
const word = (index: number, field: number): number => index * CLASS_WORDS + field;
const classSlot = (index: number, position: number): number =>
  CLASS_SLOTS + index * CLASS_CAPACITY + (position & CLASS_MASK);
const freeSlot = (position: number): number => FREE_SLOTS + (position & FREE_MASK);
const held = (head: number, tail: number): number => (tail - head) | 0;

/**
 * Words one worker thread shares with the main thread to allocate without a round trip. Each size
 * class is a ring of blocks the main thread already allocated from its heap; the worker takes from
 * the head and only the main thread fills the tail. Frees travel the other way in one ring the main
 * thread empties. Each ring has one writer per end, so neither side locks or waits.
 */
export function heapCacheBuffer(): SharedArrayBuffer {
  return new SharedArrayBuffer(TOTAL_WORDS * WORD_BYTES);
}

/** The worker's end of its thread's heap cache. */
export class LocalHeap {
  readonly #words: Int32Array<SharedArrayBuffer>;
  constructor(
    buffer: SharedArrayBuffer,
    /** Wakes the main thread to top the cache up or empty the free ring; never blocks. */
    private readonly ring: () => void,
  ) {
    this.#words = new Int32Array(buffer);
  }
  /** A block the main thread reserved for `bytes`, or 0 when the main thread must allocate it. */
  take(bytes: number): number {
    const index = sizeClass(bytes);
    if (index < 0) return 0;
    const words = this.#words,
      head = Atomics.load(words, word(index, ClassWord.Head)),
      tail = Atomics.load(words, word(index, ClassWord.Tail));
    if (head === tail) {
      Atomics.add(words, word(index, ClassWord.Misses), 1);
      return 0;
    }
    const address = Atomics.load(words, classSlot(index, head));
    Atomics.store(words, word(index, ClassWord.Head), (head + 1) | 0);
    if (held(head, tail) === LOW_WATER + 1) this.ring();
    return address >>> 0;
  }
  /** Queues `address` for the main thread to free; false when the ring is full. */
  give(address: number): boolean {
    const words = this.#words,
      head = Atomics.load(words, FREE_HEAD),
      tail = Atomics.load(words, FREE_TAIL),
      queued = held(head, tail);
    if (queued >= FREE_CAPACITY) return false;
    Atomics.store(words, freeSlot(tail), address | 0);
    Atomics.store(words, FREE_TAIL, (tail + 1) | 0);
    if (queued + 1 === FREE_CAPACITY / HALF) this.ring();
    return true;
  }
}

/** The main heap operations a cache draws on. */
export interface CacheHeap {
  alloc(bytes: number): number;
  free(address: number): void;
}
/** Blocks a size class starts with; a class that runs dry doubles, up to `CLASS_CAPACITY`. */
const INITIAL_LEVEL = 8;

/**
 * The main thread's end of one worker thread's heap cache. Every block in a ring is already live in
 * the main heap at its size, so any thread can free, resize or measure a block the worker took.
 */
export class HeapReserve {
  readonly buffer = heapCacheBuffer();
  readonly #words = new Int32Array(this.buffer);
  readonly #levels: number[] = Array.from({ length: SIZE_CLASSES }, () => INITIAL_LEVEL);
  readonly #misses: number[] = Array.from({ length: SIZE_CLASSES }, () => 0);
  constructor(private readonly heap: CacheHeap) {}
  /** Times the worker found a size class empty and sent the allocation to the main thread. */
  get misses(): number {
    let total = 0;
    for (let index = 0; index < SIZE_CLASSES; index++)
      total += Atomics.load(this.#words, word(index, ClassWord.Misses));
    return total;
  }
  /** Frees what the worker queued, then tops each size class up to its level. */
  service(): void {
    this.#drain();
    for (let index = 0; index < SIZE_CLASSES; index++) this.#refill(index);
  }
  /** After the thread ended: frees its queued frees and every block it did not take. */
  reclaim(): void {
    this.#drain();
    const words = this.#words;
    for (let index = 0; index < SIZE_CLASSES; index++) {
      let head = Atomics.load(words, word(index, ClassWord.Head));
      const tail = Atomics.load(words, word(index, ClassWord.Tail));
      for (; head !== tail; head = (head + 1) | 0)
        this.heap.free(Atomics.load(words, classSlot(index, head)) >>> 0);
      Atomics.store(words, word(index, ClassWord.Head), head);
    }
  }
  #drain(): void {
    const words = this.#words;
    let head = Atomics.load(words, FREE_HEAD);
    const tail = Atomics.load(words, FREE_TAIL);
    try {
      while (head !== tail) {
        const address = Atomics.load(words, freeSlot(head)) >>> 0;
        head = (head + 1) | 0;
        this.heap.free(address);
      }
    } finally {
      Atomics.store(words, FREE_HEAD, head);
    }
  }
  #refill(index: number): void {
    const words = this.#words,
      misses = Atomics.load(words, word(index, ClassWord.Misses));
    if (misses !== this.#misses[index]) {
      this.#misses[index] = misses;
      this.#levels[index] = Math.min(CLASS_CAPACITY, HALF * (this.#levels[index] ?? 0));
    }
    const level = this.#levels[index] ?? 0,
      head = Atomics.load(words, word(index, ClassWord.Head));
    let tail = Atomics.load(words, word(index, ClassWord.Tail));
    while (held(head, tail) < level) {
      const address = this.heap.alloc(classSize(index));
      if (!address) break;
      Atomics.store(words, classSlot(index, tail), address);
      tail = (tail + 1) | 0;
    }
    Atomics.store(words, word(index, ClassWord.Tail), tail);
  }
}
