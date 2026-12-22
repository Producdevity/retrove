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
  async #drain(work: () => Promise<boolean | undefined>): Promise<boolean> {
    if (this.#draining) return false;
    this.#draining = true;
    try {
      return Boolean(await work());
    } finally {
      this.#draining = false;
    }
  }
  /** Runs the queued dispatch blocks; true when there was one. */
  async drainDispatch(): Promise<boolean> {
    // Delayed blocks and sources of other queues do not wait for the main queue.
    if (this.#draining) await this.dispatch()?.pollDelayed?.();
    return this.#drain(async () => this.dispatch()?.pollMain?.());
  }
  /** Runs the operations of the main queue, then the callbacks the frameworks have for the loop. */
  async drainOperations(): Promise<boolean> {
    const performed = await this.#drain(() => this.operations().pumpOperations());
    return (await this.operations().pumpRequests()) || performed;
  }
  async drain(): Promise<boolean> {
    const operations = await this.drainOperations();
    return (await this.drainDispatch()) || operations;
  }
  pending(): boolean {
    const operations = this.operations();
    if (operations.hasRequest()) return true;
    if (this.#draining) return Boolean(this.dispatch()?.hasDelayed?.());
    return operations.hasMainOperation() || Boolean(this.dispatch()?.hasPendingMain?.());
  }
}
