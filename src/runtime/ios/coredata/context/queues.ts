import { CdClass, ErrorCode } from "../constants";
import { CoreDataError } from "../errors";
import { invalid } from "../host";
import { Argument, type HostResult } from "../../objc/host";
import { isLandingPad } from "../../objc/key-value-raising";
import { Concurrency, type ContextState } from "../object/state";
import type { Contexts } from "./contexts";
import type { Steps } from "./steps";

const LABEL = "NSManagedObjectContext Queue";
const { Context } = CdClass;
type Attempt<Result> = () => Promise<Result>;

/** The queues contexts work on: one of a context's own, or the main one. */
export class ContextQueues {
  constructor(
    private readonly contexts: Contexts,
    private readonly steps: Steps,
  ) {}
  get #dispatch() {
    return this.contexts.objects.host.core.late.dispatch();
  }
  /** The context's dispatch queue, or 0 for the main one. */
  #queueOf(context: ContextState): number {
    if (context.concurrency === Concurrency.Private)
      context.queue ||= this.#dispatch.createQueue(LABEL);
    return context.queue;
  }
  #own(context: ContextState, selector: string): number {
    if (context.concurrency === Concurrency.Confinement)
      throw invalid(
        `Can only use -${selector} on an NSManagedObjectContext that was created with a queue.`,
      );
    return this.#queueOf(context);
  }
  /**
   * Does host work on the queue of a context, then has the calling thread `finish`: the attempt it
   * is given returns what the work did or throws what stopped it.
   */
  on<Result>(
    context: ContextState,
    work: Attempt<Result>,
    finish: (attempt: Attempt<Result>) => Promise<HostResult>,
  ): HostResult | Promise<HostResult> {
    const { steps } = this,
      turn = this.#dispatch.turn(this.#queueOf(context));
    if (!turn) return this.#onMain(work, finish);
    const run = () =>
      finish(async () => {
        turn.begin();
        try {
          return await work();
        } finally {
          turn.end();
        }
      });
    return turn.ready() ? run() : steps.waitThen(turn.ready, run);
  }
  #onMain<Result>(
    work: Attempt<Result>,
    finish: (attempt: Attempt<Result>) => Promise<HostResult>,
  ): HostResult {
    let attempt: Attempt<Result> | undefined;
    this.steps.onMain(async () => {
      try {
        const result = await work();
        attempt = () => Promise.resolve(result);
      } catch (error) {
        const stranded = isLandingPad(error);
        const failure = stranded
          ? new CoreDataError(ErrorCode.Save, "The parent context's thread raised an exception")
          : error;
        attempt = () => Promise.reject(failure);
        // An exception belongs to the thread that raised it.
        if (stranded) throw error;
      }
    });
    return this.steps.waitThen(
      () => attempt !== undefined,
      () => attempt && finish(attempt),
    );
  }
  install(): void {
    const { contexts } = this,
      { host } = contexts.objects;
    host.method(Context, false, "performBlock:", async (self, args) => {
      const context = contexts.table.of(self),
        queue = this.#own(context, "performBlock:");
      host.retain(self);
      await this.#dispatch.enqueue(queue, args(Argument.First), [], async () => {
        await contexts.process(context);
        await host.release(self);
      });
    });
    host.method(Context, false, "performBlockAndWait:", (self, args) => {
      const queue = this.#own(contexts.table.of(self), "performBlockAndWait:");
      return this.#performAndWait(queue, args(Argument.First));
    });
  }
  #performAndWait(queue: number, block: number): HostResult | Promise<HostResult> {
    const turn = this.#dispatch.turn(queue);
    if (!turn) return this.#waitForMain(queue, block);
    return turn.ready() ? turn.run(block) : this.steps.waitThen(turn.ready, () => turn.run(block));
  }
  async #waitForMain(queue: number, block: number): Promise<HostResult> {
    const job = { done: false };
    await this.#dispatch.enqueue(queue, block, [], () => {
      job.done = true;
      return Promise.resolve();
    });
    return { wait: () => (job.done ? 0 : undefined) };
  }
}
