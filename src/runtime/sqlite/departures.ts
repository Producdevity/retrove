/** A callback was left by an exception: a longjmp, a C++ throw, the end of its thread or of the run. */
interface Departure {
  readonly error: unknown;
  /** The call into SQLite that called back. */
  readonly depth: number;
  readonly after: (() => void)[];
}
/**
 * Lets callbacks throw although SQLite's frames cannot be skipped, which would leave its stack, its
 * locks and the statement as they were: SQLite first finishes the call, and that throws the error.
 */
export class Departures {
  #depth = 0;
  #current: Departure | undefined;
  /** Makes a call into SQLite. */
  enter<T>(call: () => T): T {
    const depth = ++this.#depth;
    let result: T;
    try {
      result = call();
    } catch (error) {
      this.#take(depth);
      throw error;
    } finally {
      this.#depth--;
    }
    const departure = this.#take(depth);
    if (!departure) return result;
    for (const restore of departure.after) restore();
    throw departure.error;
  }
  #take(depth: number): Departure | undefined {
    const departure = this.#current;
    if (departure?.depth !== depth) return undefined;
    this.#current = undefined;
    return departure;
  }
  /** Runs `restore` once SQLite has finished the call that a callback leaves. */
  afterwards(restore: () => void): void {
    this.#current?.after.push(restore);
  }
  /**
   * `callback` for SQLite to call; when it throws, SQLite gets the answer of `leave`. So it does from
   * then on for a callback that is the `guest`'s, whose code has left already.
   */
  callback<A extends unknown[], R>(
    callback: (...args: A) => R,
    leave: (...args: A) => R,
    guest: boolean,
  ): (...args: A) => R {
    return (...args) => {
      const depth = this.#depth;
      if (guest && this.#current?.depth === depth) return leave(...args);
      try {
        return callback(...args);
      } catch (error) {
        this.#current ??= { error, depth, after: [] };
        return leave(...args);
      }
    };
  }
}
