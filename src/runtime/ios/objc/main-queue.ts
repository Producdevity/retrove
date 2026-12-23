import { after, type Eventually } from "../libc/files/eventually";
import type { FoundationObjects } from "./late-bindings";
import type { DispatchService } from "./runtime-types";

type Operations = Pick<
  FoundationObjects,
  "pumpOperations" | "hasMainOperation" | "pumpRequests" | "hasRequest"
>;

/**
 * The main queue: dispatch's blocks and the operations of +[NSOperationQueue mainQueue]. A block
 * of it that runs the main loop keeps the ones after it waiting, as in libdispatch.
 */
export class MainQueue {
  #draining = false;
  constructor(
    private readonly dispatch: () => DispatchService | undefined,
    private readonly operations: () => Operations,
  ) {}
  readonly #performOperations = () => this.operations().pumpOperations();
  readonly #runBlocks = () => this.dispatch()?.pollMain?.() ?? false;
  readonly #drained = (): void => {
    this.#draining = false;
  };
  #drain(work: () => Eventually<boolean>): Eventually<boolean> {
    if (this.#draining) return false;
    this.#draining = true;
    let ran: Eventually<boolean> = false;
    try {
      ran = work();
    } finally {
      if (!(ran instanceof Promise)) this.#drained();
    }
    return ran instanceof Promise ? ran.finally(this.#drained) : ran;
  }
  /** Runs the queued dispatch blocks; true when there was one. */
  drainDispatch(): Eventually<boolean> {
    // Delayed blocks and sources of other queues do not wait for the main queue.
    const delayed = this.#draining ? this.dispatch()?.pollDelayed?.() : undefined;
    return delayed
      ? delayed.then(() => this.#drain(this.#runBlocks))
      : this.#drain(this.#runBlocks);
  }
  /** Runs the operations of the main queue, then the callbacks the frameworks have for the loop. */
  drainOperations(): Eventually<boolean> {
    return after(this.#drain(this.#performOperations), (performed) =>
      after(this.operations().pumpRequests(), (called) => called || performed),
    );
  }
  drain(): Eventually<boolean> {
    return after(this.drainOperations(), (operations) =>
      after(this.drainDispatch(), (blocks) => blocks || operations),
    );
  }
  pending(): boolean {
    const operations = this.operations();
    if (operations.hasRequest()) return true;
    if (this.#draining) return Boolean(this.dispatch()?.hasDelayed?.());
    return operations.hasMainOperation() || Boolean(this.dispatch()?.hasPendingMain?.());
  }
}
