import { SMALL_BLOCK_LIMIT } from "../../../memory/guest-memory";
import { LocalHeap } from "../heap-cache";

/** One thread's part in a heap cache stress test, run on a worker of its own. */
export interface HeapWorkload {
  readonly cache: SharedArrayBuffer;
  /** Bytes from the guest heap's base; a held block's first word is its holder's id, else 0. */
  readonly memory: SharedArrayBuffer;
  readonly base: number;
  /** Blocks in flight from the producer to the consumer. */
  readonly mailbox: SharedArrayBuffer;
  readonly producer: boolean;
  readonly id: number;
  readonly rounds: number;
}
interface Port {
  post(message: unknown): void;
  listen(handler: (message: unknown) => void): void;
}

const WORD_BYTES = 4;
/** How long an empty cache waits for the main thread's refill before trying again. */
const RETRY_MS = 1;

function workload(value: unknown): value is HeapWorkload {
  if (typeof value !== "object" || value === null) return false;
  const fields: Record<string, unknown> = { ...value };
  return (
    fields.cache instanceof SharedArrayBuffer &&
    fields.memory instanceof SharedArrayBuffer &&
    fields.mailbox instanceof SharedArrayBuffer &&
    typeof fields.base === "number" &&
    typeof fields.producer === "boolean" &&
    typeof fields.id === "number" &&
    typeof fields.rounds === "number"
  );
}

class Participant {
  readonly #heap: LocalHeap;
  readonly #marks: Int32Array<SharedArrayBuffer>;
  readonly #mailbox: Int32Array<SharedArrayBuffer>;
  readonly #pause = new Int32Array(new SharedArrayBuffer(WORD_BYTES));
  constructor(private readonly work: HeapWorkload) {
    this.#heap = new LocalHeap(work.cache, () => undefined);
    this.#marks = new Int32Array(work.memory);
    this.#mailbox = new Int32Array(work.mailbox);
  }
  #mark(address: number): number {
    return (address - this.work.base) / WORD_BYTES;
  }
  /** Takes a block and marks it held; throws when another thread holds it too. */
  take(bytes: number): number {
    let address = this.#heap.take(bytes);
    while (!address) {
      Atomics.wait(this.#pause, 0, 0, RETRY_MS);
      address = this.#heap.take(bytes);
    }
    const holder = Atomics.compareExchange(this.#marks, this.#mark(address), 0, this.work.id);
    if (holder !== 0)
      throw new Error(`Block ${address} handed out while thread ${holder} held it.`);
    return address;
  }
  give(address: number, holder: number): void {
    const was = Atomics.compareExchange(this.#marks, this.#mark(address), holder, 0);
    if (was !== holder) throw new Error(`Block ${address} was held by ${was}, not ${holder}.`);
    while (!this.#heap.give(address)) Atomics.wait(this.#pause, 0, 0, RETRY_MS);
  }
  /** Sends a block to the consumer, or receives one from the producer. */
  exchange(round: number, address: number): number {
    const mailbox = this.#mailbox,
      slot = round % mailbox.length;
    if (address) {
      for (let held = Atomics.load(mailbox, slot); held !== 0; held = Atomics.load(mailbox, slot))
        Atomics.wait(mailbox, slot, held);
      Atomics.store(mailbox, slot, address);
      Atomics.notify(mailbox, slot);
      return address;
    }
    let received = Atomics.load(mailbox, slot);
    while (received === 0) {
      Atomics.wait(mailbox, slot, 0);
      received = Atomics.load(mailbox, slot);
    }
    Atomics.store(mailbox, slot, 0);
    Atomics.notify(mailbox, slot);
    return received;
  }
  run(): void {
    const { producer, rounds, id } = this.work;
    for (let round = 0; round < rounds; round++) {
      const bytes = round % (SMALL_BLOCK_LIMIT + 1);
      const own = this.take(bytes);
      this.give(own, id);
      if (producer) this.exchange(round, this.take(bytes));
      else this.give(this.exchange(round, 0), this.work.id - 1);
    }
  }
}

/** Runs the workload the test posts, then posts `{ done: true }` or `{ error }`. */
export function serveHeapWorkload(port: Port): void {
  port.listen((message) => {
    if (!workload(message)) return;
    try {
      new Participant(message).run();
      port.post({ done: true });
    } catch (error) {
      port.post({ error: String(error) });
    }
  });
}
