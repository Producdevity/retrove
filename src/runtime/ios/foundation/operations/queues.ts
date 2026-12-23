import type { Eventually } from "../../libc/files/eventually";
import { ExceptionName, GuestRaise } from "../exceptions";
import { OperationClass, type OperationHost } from "./host";
const DEFAULT_CONCURRENCY = -1;
const WORKER_LIMIT = 4;
const MAIN_THREAD = 1;
interface Queue {
  readonly pointer: number;
  readonly pending: number[];
  readonly active: Set<number>;
  readonly main: boolean;
  maximum: number;
  suspended: boolean;
  name: number;
  /** Whether a thread starts its operations, which can wait in the app's methods, */
  pumping: boolean;
  /** and whether it has to look again, because something changed meanwhile. */
  changed: boolean;
}
const BEGUN = [
  ["isExecuting", "executing"],
  ["isFinished", "finished"],
] as const;
const emptyQueue = (pointer: number, main: boolean): Queue => ({
  ...{ pointer, main, pending: [], active: new Set(), name: 0 },
  maximum: main ? 1 : DEFAULT_CONCURRENCY,
  ...{ suspended: false, pumping: false, changed: false },
});
const isIdle = ({ pending, active }: Queue): boolean => pending.length + active.size === 0;
const refused = (reason: string): GuestRaise =>
  new GuestRaise(ExceptionName.InvalidArgument, `*** -[NSOperationQueue addOperation:]: ${reason}`);
export class OperationQueues {
  private readonly queues = new Map<number, Queue>();
  private readonly queued = new Set<number>();
  /** The queue whose operation each worker thread runs. */
  private readonly running = new Map<number, number>();
  /** Whether something changed since the main queue's operations were last looked at. */
  private mainChanged = false;
  private mainPointer = 0;
  constructor(
    private readonly host: OperationHost,
    private readonly queueClass: number,
  ) {}
  main(): number {
    if (!this.mainPointer) {
      this.mainPointer = this.host.alloc(this.queueClass);
      this.queues.set(this.mainPointer, emptyQueue(this.mainPointer, true));
    }
    return this.mainPointer;
  }
  /** The queue that started the running operation; on the main thread always the main queue. */
  current(): number {
    const thread = this.host.currentThread();
    return thread === MAIN_THREAD ? this.main() : (this.running.get(thread) ?? 0);
  }
  private async start(queue: number, operation: number): Promise<void> {
    const thread = this.host.currentThread();
    this.running.set(thread, this.host.retain(queue));
    try {
      await this.host.send(operation, "start");
    } finally {
      this.running.delete(thread);
      await this.host.release(operation);
      await this.host.release(queue);
    }
  }
  /** Whether a worker thread runs the operation for a queue. */
  runs(operation: number): boolean {
    for (const { active, main } of this.queues.values())
      if (!main && active.has(operation)) return true;
    return false;
  }
  get(self: number): Queue {
    let state = this.queues.get(self);
    if (!state) {
      state = emptyQueue(self, false);
      this.queues.set(self, state);
    }
    return state;
  }
  async add(self: number, operation: number): Promise<void> {
    if (!this.host.isKind(operation, OperationClass.Base)) throw new Error("Expected NSOperation.");
    if (this.queued.has(operation)) throw refused("operation is already enqueued on a queue");
    // Another thread can add it as well while it answers.
    this.queued.add(operation);
    for (const [state, name] of BEGUN)
      if (await this.host.send(operation, state)) {
        this.queued.delete(operation);
        throw refused(`operation is ${name} and cannot be enqueued`);
      }
    const queue = this.get(self);
    // A queue lives until its operations have finished.
    if (isIdle(queue)) this.host.retain(self);
    queue.pending.push(this.host.retain(operation));
    await this.pump(false);
  }
  /**
   * Starts what is ready on worker threads, and with `main` runs the operations of the main queue,
   * which may themselves run the main loop; true when there was one.
   */
  pump(main: boolean): Eventually<boolean> {
    this.mainChanged = !main;
    return this.pending() > 0 && this.startReady(main);
  }
  private async startReady(main: boolean): Promise<boolean> {
    for (const [queue, state] of this.queues) if (!state.main) await this.startQueue(queue, state);
    const state = this.queues.get(this.mainPointer);
    return main && state ? this.runMain(state) : false;
  }
  private async startQueue(queue: number, state: Queue): Promise<void> {
    state.changed = true;
    if (state.pumping) return;
    state.pumping = true;
    try {
      while (state.changed) {
        state.changed = false;
        await this.startWorkers(queue, state);
      }
    } finally {
      state.pumping = false;
    }
  }
  /** Whether the main queue has an operation and something changed since it was last looked at. */
  hasMain(): boolean {
    const state = this.queues.get(this.mainPointer);
    return this.mainChanged && !!state && !state.suspended && state.pending.length > 0;
  }
  private async collect(state: Queue): Promise<void> {
    for (const operation of [...state.active])
      if (await this.host.send(operation, "isFinished")) await this.finished(state, operation);
  }
  /** Takes the operations that are ready one by one, retained, while fewer than `maximum` run. */
  private async *ready(state: Queue, maximum: number): AsyncGenerator<number> {
    for (const operation of await this.byPriority(state.pending)) {
      if (state.suspended || state.active.size >= maximum) return;
      if (!(await this.host.send(operation, "isReady"))) continue;
      state.pending.splice(state.pending.indexOf(operation), 1);
      state.active.add(operation);
      // It counts as finished before its -start and completion block have returned.
      yield this.host.retain(operation);
    }
  }
  private async startWorkers(queue: number, state: Queue): Promise<void> {
    await this.collect(state);
    const maximum = state.maximum === DEFAULT_CONCURRENCY ? WORKER_LIMIT : state.maximum;
    for await (const operation of this.ready(state, maximum))
      this.host.worker(
        operation,
        () => this.start(queue, operation),
        async () => {
          await this.pump(false);
        },
      );
  }
  private async runMain(state: Queue): Promise<boolean> {
    await this.collect(state);
    let ran = false;
    for await (const operation of this.ready(state, 1)) {
      ran = true;
      try {
        await this.host.send(operation, "start");
        if (await this.host.send(operation, "isFinished")) await this.finished(state, operation);
      } finally {
        await this.host.release(operation);
      }
    }
    return ran;
  }
  /** Highest queuePriority first; equal priorities keep the order they were added in. */
  private async byPriority(pending: readonly number[]): Promise<number[]> {
    const ranked: { operation: number; priority: number }[] = [];
    for (const operation of [...pending])
      ranked.push({
        operation,
        priority: Number(await this.host.send(operation, "queuePriority")) | 0,
      });
    return ranked
      .sort((left, right) => right.priority - left.priority)
      .map(({ operation }) => operation);
  }
  private async finished(state: Queue, operation: number): Promise<void> {
    if (!state.active.delete(operation)) return;
    this.queued.delete(operation);
    const idle = isIdle(state);
    await this.host.release(operation);
    if (idle) await this.host.release(state.pointer);
  }
  pending(): number {
    let count = 0;
    for (const state of this.queues.values()) count += state.pending.length + state.active.size;
    return count;
  }
  async cancel(self: number): Promise<void> {
    const state = this.get(self);
    const operations = [...state.pending, ...state.active];
    for (const operation of operations) this.host.retain(operation);
    for (const operation of operations) {
      await this.host.send(operation, "cancel");
      await this.host.release(operation);
    }
    await this.pump(false);
  }
  async destroy(self: number): Promise<void> {
    const state = this.get(self);
    if (state.pending.length || state.active.size)
      throw new Error("Cannot deallocate a queue with unfinished operations.");
    this.queues.delete(self);
    await this.host.release(state.name);
    this.host.destroy(self);
  }
}
