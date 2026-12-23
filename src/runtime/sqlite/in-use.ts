/** Puts off what would free a thing that a waiting call goes on with. */
export class InUse {
  #calls = 0;
  readonly #later: (() => unknown)[] = [];
  async during<T>(work: () => Promise<T>): Promise<T> {
    this.#calls++;
    try {
      return await work();
    } finally {
      if (!--this.#calls) await Promise.all(this.#later.splice(0).map((put) => put()));
    }
  }
  /** Runs `work` once no call waits; undefined when that is later. */
  after<T>(work: () => T): T | undefined {
    if (!this.#calls) return work();
    this.#later.push(work);
    return undefined;
  }
}
