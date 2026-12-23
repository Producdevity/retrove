import type { GuestImport } from "../libc/guest-imports";
import { DelayedItems, wideArgument } from "./delayed-blocks";
import { functionAt, queueAt, type DispatchContext } from "./dispatch-context";
import type { InlineCalls } from "./dispatch-inline";
import { blockInPlace, copiedBlock, functionJob, jobWork, type Job } from "./dispatch-jobs";
import type { DispatchQueue, Work } from "./dispatch-queues";

type Args = (index: number) => number;
/** Reads the job a call passes from its arguments. */
type JobSource = (a: Args) => Promise<Job> | Job;
/** The same for calls that finish before their caller goes on. */
type CallerJobSource = (a: Args) => Job;
const Call = { Queue: 0, Block: 1, Context: 1, Function: 2 } as const;
/** The 64-bit time fills the first two argument words. */
const After = { Queue: 2, Block: 3, Context: 3, Function: 4 } as const;
const Apply = { Iterations: 0, Queue: 1, Block: 2, Context: 2, Function: 3 } as const;
const Once = { Predicate: 0, Block: 1, Context: 1, Function: 2 } as const;
/** Concurrent iterations of one dispatch_apply. */
const APPLY_LANES = 4;

interface DelayedWork {
  readonly queue: DispatchQueue;
  readonly work: Work;
  readonly dispose: () => Promise<void>;
}

/** dispatch_async, dispatch_sync, dispatch_after, dispatch_apply and dispatch_once. */
export class Submissions {
  readonly delayed = new DelayedItems<DelayedWork>();
  constructor(
    private readonly context: DispatchContext,
    private readonly inline: InlineCalls,
  ) {}

  /** Posts the delayed work that came due. */
  fireDelayed(): Promise<void> | undefined {
    return this.delayed.isDue() ? this.#postDue() : undefined;
  }
  async #postDue(): Promise<void> {
    for (const { queue, work } of this.delayed.take()) {
      this.context.scheduler.post(queue, work);
      await this.context.lifetime.release(queue);
    }
  }

  #queue(a: Args, at: number): DispatchQueue {
    return queueAt(this.context, a(at));
  }

  #async(a: Args, source: JobSource, barrier: boolean): Promise<void> | undefined {
    const queue = this.#queue(a, Call.Queue),
      post = (job: Job) => {
        this.context.scheduler.post(queue, jobWork(this.context, job, { barrier }));
      },
      job = source(a);
    if (job instanceof Promise) return job.then(post);
    post(job);
    return undefined;
  }

  async #after(a: Args, source: JobSource): Promise<void> {
    const { lifetime } = this.context;
    const queue = this.#queue(a, After.Queue),
      job = await source(a),
      work = jobWork(this.context, job);
    lifetime.retain(queue);
    const dispose = async () => {
      await job.dispose?.();
      await lifetime.release(queue);
    };
    if (!this.delayed.add(wideArgument(a, 0), { queue, work, dispose })) await dispose();
  }

  #sync(a: Args, source: CallerJobSource, barrier: boolean) {
    const job = source(a);
    return this.inline.sync(this.#queue(a, Call.Queue), job.fn, job.arg, barrier);
  }

  #apply(a: Args, source: CallerJobSource) {
    const { scheduler } = this.context;
    const queue = this.#queue(a, Apply.Queue),
      total = a(Apply.Iterations),
      job = source(a);
    if (!total) return 0;
    if (scheduler.deadlockedOn(queue, false))
      throw new Error("dispatch_apply on a queue the calling thread already owns would deadlock");
    const progress = { next: 0, done: 0 };
    const launch = (): void => {
      scheduler.post(queue, {
        ...jobWork(this.context, job, { extra: [progress.next++] }),
        done: () => {
          progress.done++;
          if (progress.next < total) launch();
        },
      });
    };
    for (let lane = 0; lane < Math.min(total, APPLY_LANES); lane++) launch();
    return { wait: () => (progress.done === total ? 0 : undefined) };
  }

  imports(): Record<string, GuestImport> {
    const { context } = this;
    const copied =
      (at: number): JobSource =>
      (a) =>
        copiedBlock(context, a(at));
    const inPlace =
      (at: number): CallerJobSource =>
      (a) =>
        blockInPlace(context, a(at));
    const callback =
      (target: number, fn: number): CallerJobSource =>
      (a) =>
        functionJob(a(fn), a(target));
    return {
      _dispatch_async: (a) => this.#async(a, copied(Call.Block), false),
      _dispatch_async_f: (a) => this.#async(a, callback(Call.Context, Call.Function), false),
      _dispatch_barrier_async: (a) => this.#async(a, copied(Call.Block), true),
      _dispatch_barrier_async_f: (a) => this.#async(a, callback(Call.Context, Call.Function), true),
      _dispatch_sync: (a) => this.#sync(a, inPlace(Call.Block), false),
      _dispatch_sync_f: (a) => this.#sync(a, callback(Call.Context, Call.Function), false),
      _dispatch_barrier_sync: (a) => this.#sync(a, inPlace(Call.Block), true),
      _dispatch_barrier_sync_f: (a) => this.#sync(a, callback(Call.Context, Call.Function), true),
      _dispatch_after: (a) => this.#after(a, copied(After.Block)),
      _dispatch_after_f: (a) => this.#after(a, callback(After.Context, After.Function)),
      _dispatch_apply: (a) => this.#apply(a, inPlace(Apply.Block)),
      _dispatch_apply_f: (a) => this.#apply(a, callback(Apply.Context, Apply.Function)),
      _dispatch_once: (a) => {
        const job = blockInPlace(context, a(Once.Block));
        return this.inline.once(a(Once.Predicate), job.fn, job.arg);
      },
      _dispatch_once_f: (a) =>
        this.inline.once(a(Once.Predicate), functionAt(a(Once.Function)), a(Once.Context)),
    };
  }
}
