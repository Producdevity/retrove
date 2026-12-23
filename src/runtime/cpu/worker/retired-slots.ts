/** Slots kept in shared memory until every worker saw them; a module has at most a few hundred. */
const RING = 4096;
const HEAD = 0;
const FIRST_SEEN = 1;

/** The words of a `RetiredSlots` for `workers` workers. */
export const retiredWords = (workers: number): number => FIRST_SEEN + workers + RING;

/**
 * Table slots the main thread took from modules that nothing leads to any more, in the order it did,
 * and how far each worker is in giving them up. The counts only grow, wrapping around as 32-bit
 * integers. A worker counts slots as given up only outside translated code, after it emptied them
 * in its own table; the main thread hands a slot out again once every running worker did.
 */
export class RetiredSlots {
  /** Main side: workers with a thread. The others have no code. */
  readonly #running = new Set<number>();
  constructor(
    private readonly words: Int32Array<SharedArrayBuffer>,
    /** Index of the first of its words. */
    private readonly first: number,
    private readonly workers: number,
  ) {}
  /** How many slots were ever retired. */
  get head(): number {
    return Atomics.load(this.words, this.first + HEAD);
  }
  #seen(worker: number): number {
    return Atomics.load(this.words, this.first + FIRST_SEEN + worker);
  }
  #at(count: number): number {
    return this.first + FIRST_SEEN + this.workers + (count & (RING - 1));
  }
  /** Main side: a thread starts on `worker` with an empty table; returns the count it starts from. */
  start(worker: number): number {
    const head = this.head;
    Atomics.store(this.words, this.first + FIRST_SEEN + worker, head);
    this.#running.add(worker);
    return head;
  }
  /** Main side: the worker's thread ended and left translated code for good. */
  stop(worker: number): void {
    this.#running.delete(worker);
  }
  /**
   * Main side: retires slots after the last way to them is gone. Returns a ticket for `released`, or
   * undefined when a worker is so far behind that it would miss some.
   */
  retire(slots: readonly number[]): number | undefined {
    const head = this.head,
      next = (head + slots.length) | 0;
    for (const worker of this.#running)
      if (((next - this.#seen(worker)) | 0) > RING) return undefined;
    if (slots.length > RING) return undefined;
    slots.forEach((slot, k) => {
      this.words[this.#at(head + k)] = slot;
    });
    Atomics.store(this.words, this.first + HEAD, next);
    return next;
  }
  /** Main side: whether every running worker gave up the slots of `ticket`. */
  released(ticket: number): boolean {
    for (const worker of this.#running) if (((this.#seen(worker) - ticket) | 0) < 0) return false;
    return true;
  }
  /** Worker side, outside translated code: gives up the slots retired since `seen`; returns the new count. */
  giveUp(worker: number, seen: number, empty: (slot: number) => void): number {
    const { head } = this;
    if (head === seen) return seen;
    for (let count = seen; count !== head; count = (count + 1) | 0)
      empty(this.words[this.#at(count)] ?? 0);
    Atomics.store(this.words, this.first + FIRST_SEEN + worker, head);
    return head;
  }
}
