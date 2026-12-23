import { GuestContext } from "../core-foundation/guest-context";

/** The context of a port, which outlives an invalidation for as long as callouts use its info. */
export class PortContext {
  #callouts = 0;
  #ended = false;
  private constructor(private readonly context: GuestContext) {}
  static async copy(host: Parameters<typeof GuestContext.copy>[0], at: number) {
    return new PortContext(await GuestContext.copy(host, at));
  }
  get info(): number {
    return this.context.info;
  }
  write(to: number): void {
    this.context.write(to);
  }
  /** Runs a callout with the info. */
  async use<T>(callout: (info: number) => Promise<T>): Promise<T> {
    this.#callouts++;
    try {
      return await callout(this.info);
    } finally {
      this.#callouts--;
      if (this.#ended) await this.release();
    }
  }
  async release(): Promise<void> {
    this.#ended = true;
    if (!this.#callouts) await this.context.release();
  }
}
