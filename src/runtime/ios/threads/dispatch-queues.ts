import { DispatchObject } from "./dispatch-objects";

export const QueuePriority = { Default: 0, High: 2, Low: -2, Background: -0x8000 } as const;
export const QueueKind = { Main: "main", Global: "global", Custom: "custom" } as const;
export type QueueKind = (typeof QueueKind)[keyof typeof QueueKind];

/** A guest function call a queue runs, with what to do once it returned. */
export interface Work {
  readonly fn: number;
  readonly args: readonly number[];
  /** Runs alone on a concurrent queue; ignored on serial and global queues. */
  readonly barrier?: boolean;
  /** The queue whose work this is when a target queue runs it on its behalf. */
  readonly origin?: DispatchQueue;
  readonly done?: () => Promise<void> | void;
  /** Takes the queue's turn for a thread that waits for it; nothing is started. */
  readonly take?: (finished: () => void) => void;
}
/** Starts one work item; `finished` must be called once it completed. */
export type Launch = (queue: DispatchQueue, work: Work, finished: () => void) => void;
export interface SpecificValue {
  readonly value: number;
  readonly destructor: number;
}

/** A queue's ordering rules: serial queues run one item at a time, concurrent ones honour barriers. */
export class DispatchQueue extends DispatchObject {
  target: DispatchQueue | undefined;
  readonly specific = new Map<number, SpecificValue>();
  readonly #items: Work[] = [];
  #active = 0;
  #exclusive = false;
  #suspensions = 0;
  constructor(
    handle: number,
    readonly kind: QueueKind,
    readonly label: number,
    readonly serial: boolean,
    private readonly launch: Launch,
  ) {
    super(handle, kind !== QueueKind.Custom);
  }
  get suspended(): boolean {
    return this.#suspensions > 0;
  }
  /** Items waiting plus items running. */
  get pending(): number {
    return this.#items.length + this.#active;
  }
  /** This queue and then each target queue. */
  *chain(): Generator<DispatchQueue> {
    yield this;
    if (this.target) yield* this.target.chain();
  }
  /** Whether work of this queue ends up on `queue`. */
  reaches(queue: DispatchQueue): boolean {
    for (let link = this.target; link; link = link.target) if (link === queue) return true;
    return queue === this;
  }
  /** Whether such work runs alone: all work on a serial queue, barriers on a concurrent one. */
  solo(barrier: boolean | undefined): boolean {
    return this.serial || (this.kind === QueueKind.Custom && barrier === true);
  }
  submit(work: Work): void {
    this.#items.push(work);
    this.#drain();
  }
  /** Whether work could start at once, ahead of nothing and beside only what may run with it. */
  canStart(barrier: boolean): boolean {
    return (
      !this.suspended &&
      !this.#items.length &&
      !this.#exclusive &&
      !(this.solo(barrier) && this.#active)
    );
  }
  /** Accounts for work the caller runs itself; `endInline` must follow. */
  beginInline(barrier: boolean): void {
    this.#begin(this.solo(barrier));
  }
  endInline(): void {
    this.#end();
  }
  suspend(): void {
    this.#suspensions++;
  }
  resume(): void {
    if (!this.#suspensions) throw new Error("Over-resume of a dispatch queue");
    if (!--this.#suspensions) this.#drain();
  }
  #begin(solo: boolean): void {
    this.#active++;
    if (solo) this.#exclusive = true;
  }
  #end(): void {
    if (!--this.#active) this.#exclusive = false;
    this.#drain();
  }
  #drain(): void {
    while (!this.suspended) {
      const next = this.#items[0];
      if (!next) return;
      const solo = this.solo(next.barrier);
      if (this.#exclusive || (solo && this.#active)) return;
      this.#items.shift();
      this.#begin(solo);
      let ended = false;
      this.launch(this, next, () => {
        if (ended) return;
        ended = true;
        this.#end();
      });
    }
  }
}

/** The queues each guest thread is running a block for, innermost last. */
export class ExecutingQueues {
  readonly #stacks = new Map<number, DispatchQueue[]>();
  push(thread: number, queue: DispatchQueue): void {
    const stack = this.#stacks.get(thread);
    if (stack) stack.push(queue);
    else this.#stacks.set(thread, [queue]);
  }
  pop(thread: number): DispatchQueue | undefined {
    const stack = this.#stacks.get(thread),
      queue = stack?.pop();
    if (stack && !stack.length) this.#stacks.delete(thread);
    return queue;
  }
  clear(thread: number): void {
    this.#stacks.delete(thread);
  }
  top(thread: number): DispatchQueue | undefined {
    return this.#stacks.get(thread)?.at(-1);
  }
  /** Whether the thread is inside a block of `queue`, or of a queue targeting it. */
  isRunning(thread: number, queue: DispatchQueue): boolean {
    return this.#stacks.get(thread)?.some((entry) => entry.reaches(queue)) ?? false;
  }
}
