import type { Eventually } from "../libc/files/eventually";
import type { DispatchLifetime } from "./dispatch-lifetime";
import type { ObjectTable } from "./dispatch-objects";
import {
  DispatchQueue,
  ExecutingQueues,
  QueueKind,
  QueuePriority,
  type Launch,
  type Work,
} from "./dispatch-queues";
import type { NestedCall } from "./block-runtime";

/** Dispatch worker threads running at once; further work waits its turn. */
const WORKER_LIMIT = 16;
const GLOBAL_LABELS = new Map<number, string>([
  [QueuePriority.High, "com.apple.root.high-priority"],
  [QueuePriority.Default, "com.apple.root.default-priority"],
  [QueuePriority.Low, "com.apple.root.low-priority"],
  [QueuePriority.Background, "com.apple.root.background-priority"],
]);
const MAIN_LABEL = "com.apple.main-thread";

export interface SchedulerThreads {
  readonly funcs: {
    readonly _pthread_self: () => number;
    readonly _pthread_main_np: () => number;
  };
  spawnDetached(target: number, args: number[], onExit: () => Promise<void>): number;
  /** Hears when an exception leaves the frames of the current thread up to a stack pointer. */
  readonly onUnwind?: (listener: (stackPointer: number) => void) => void;
}
interface MainRun {
  readonly work: Work;
  readonly origin: DispatchQueue;
  readonly finished: () => void;
}

/** Runs queued work: the main queue on the main thread, everything else on worker threads. */
export class DispatchScheduler {
  readonly main: DispatchQueue;
  readonly global = new Map<number, DispatchQueue>();
  readonly executing = new ExecutingQueues();
  readonly #mainRuns: MainRun[] = [];
  readonly #backlog: (() => void)[] = [];
  #workers = 0;
  #polling = false;
  constructor(
    readonly objects: ObjectTable,
    private readonly threads: SchedulerThreads,
    private readonly nested: NestedCall,
    private readonly lifetime: DispatchLifetime,
  ) {
    const launch: Launch = (queue, work, finished) => this.#launch(queue, work, finished);
    this.main = this.#root(QueueKind.Main, MAIN_LABEL, true, launch);
    for (const [priority, label] of GLOBAL_LABELS)
      this.global.set(priority, this.#root(QueueKind.Global, label, false, launch));
  }
  #root(kind: QueueKind, label: string, serial: boolean, launch: Launch): DispatchQueue {
    const text = this.objects.heap.string(label);
    return this.objects.create((handle) => new DispatchQueue(handle, kind, text, serial, launch));
  }
  get defaultQueue(): DispatchQueue {
    const queue = this.global.get(QueuePriority.Default);
    if (!queue) throw new Error("The default global dispatch queue is missing");
    return queue;
  }
  createQueue(label: number, serial: boolean): DispatchQueue {
    const launch: Launch = (queue, work, finished) => this.#launch(queue, work, finished);
    const queue = this.objects.create(
      (handle) => new DispatchQueue(handle, QueueKind.Custom, label, serial, launch),
    );
    queue.target = this.defaultQueue;
    return queue;
  }
  caller(): number {
    return this.threads.funcs._pthread_self();
  }
  onMainThread(): boolean {
    return Boolean(this.threads.funcs._pthread_main_np());
  }
  currentQueue(): DispatchQueue {
    return (
      this.executing.top(this.caller()) ?? (this.onMainThread() ? this.main : this.defaultQueue)
    );
  }
  hasPendingMain(): boolean {
    return this.#mainRuns.length > 0;
  }

  /** Queues work; the queue stays alive until it ran. */
  post(queue: DispatchQueue, work: Work): void {
    queue.submit(this.lifetime.holding(queue, work));
  }

  /** The first queue in `queue`'s chain that the calling thread would wait on forever. */
  deadlockedOn(queue: DispatchQueue, barrier: boolean): DispatchQueue | undefined {
    const thread = this.caller(),
      mainThread = this.onMainThread();
    let first = true;
    for (const link of queue.chain()) {
      const solo = link.solo(first && barrier);
      first = false;
      if (link.kind === QueueKind.Main && mainThread) return link;
      if (solo && this.executing.isRunning(thread, link)) return link;
    }
    return undefined;
  }

  /** Whether a synchronous call can run on the calling thread without waiting for anything. */
  canRunInline(queue: DispatchQueue, barrier: boolean): boolean {
    const root = queue.kind === QueueKind.Global || queue.target?.kind === QueueKind.Global;
    return root && queue.canStart(barrier);
  }
  enterInline(queue: DispatchQueue, barrier: boolean): void {
    queue.beginInline(barrier);
    this.executing.push(this.caller(), queue);
  }
  /** Leaves the queue entered inline when its function returned. */
  leaveInline(queue: DispatchQueue): void {
    this.executing.pop(this.caller());
    queue.endInline();
  }

  /** Runs the blocks queued so far; true when there was one. */
  pollMain(): Eventually<boolean> {
    return this.main.pending > 0 && !this.#polling && this.onMainThread() && this.#runMain();
  }
  async #runMain(): Promise<boolean> {
    let ran = false;
    this.#polling = true;
    try {
      for (let budget = this.main.pending; budget > 0; budget--) {
        const run = this.#mainRuns.shift();
        if (!run) break;
        ran = true;
        await this.#runOnMain(run);
      }
    } finally {
      this.#polling = false;
    }
    return ran;
  }

  async #runOnMain({ work, origin, finished }: MainRun): Promise<void> {
    const thread = this.caller();
    this.executing.push(thread, origin);
    try {
      await this.nested(work.fn, [...work.args]);
    } finally {
      // What is left to do, such as releasing the block, happens on the queue as well.
      try {
        await work.done?.();
      } finally {
        this.executing.pop(thread);
        finished();
      }
    }
  }

  #launch(queue: DispatchQueue, work: Work, finished: () => void): void {
    const origin = work.origin ?? queue;
    if (work.take) work.take(finished);
    else if (queue.kind === QueueKind.Main) this.#mainRuns.push({ work, origin, finished });
    else if (queue.target)
      queue.target.submit({
        ...work,
        barrier: false,
        origin,
        done: async () => {
          try {
            await work.done?.();
          } finally {
            finished();
          }
        },
      });
    else this.#spawn(work, origin, finished);
  }

  #spawn(work: Work, origin: DispatchQueue, finished: () => void): void {
    const start = (): void => {
      this.#workers++;
      const id = this.threads.spawnDetached(work.fn, [...work.args], async () => {
        try {
          await work.done?.();
        } finally {
          this.executing.clear(id);
          this.#workers--;
          finished();
          this.#startBacklog();
        }
      });
      if (!id) {
        this.#workers--;
        throw new Error("Guest dispatch worker could not start");
      }
      this.executing.push(id, origin);
    };
    if (this.#workers < WORKER_LIMIT) start();
    else this.#backlog.push(start);
  }

  #startBacklog(): void {
    while (this.#workers < WORKER_LIMIT) {
      const next = this.#backlog.shift();
      if (!next) return;
      next();
    }
  }
}
