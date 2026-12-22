import type { HandlerSlot } from "./elements";
import type { ControllerObjects } from "./objects";

/** Apple's search also ends by itself, after a time it does not document. */
const SEARCH_MS = 10_000;

/**
 * Wireless discovery. A page cannot search, but it does see a controller once the player presses
 * a button on it, so the search lasts a while for that.
 */
export class Discovery {
  readonly #completion: HandlerSlot = { block: 0 };
  #ends: number | undefined;
  constructor(private readonly objects: ControllerObjects) {}
  get active(): boolean {
    return this.#ends !== undefined;
  }
  /** A new search replaces the completion handler of one that still runs. */
  async start(block: number, now: number): Promise<void> {
    this.#ends = now + SEARCH_MS;
    await this.objects.setHandler(this.#completion, block);
  }
  stop(): void {
    if (this.active) this.#ends = -Infinity;
  }
  async pump(now: number): Promise<void> {
    if (this.#ends === undefined || now < this.#ends) return;
    this.#ends = undefined;
    const completion = { ...this.#completion };
    this.#completion.block = 0;
    try {
      await this.objects.call(completion, []);
    } finally {
      await this.objects.setHandler(completion, 0);
    }
  }
}
