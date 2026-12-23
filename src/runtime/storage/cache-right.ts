import { SaveDatabase } from "./names";
import { SavesInUse } from "./saves-in-use";

type Release = () => void;

/** A tab that runs lets go within moments; one that the system has frozen may never do so. */
export const LET_GO_LIMIT_MS = 5000;

/**
 * Decides whether this tab may answer reads from memory. A caching tab holds the cache lock
 * exclusively. Any other tab must hold that lock too, shared, before it touches the saves: it steals
 * the signal lock, which tells the caching tab, and then waits. So nobody can write until the cache
 * is gone, and nobody can start one while a second tab is there. Without the lock the saves stay shut.
 */
export class CacheRight {
  #sole = false;
  #stolen = false;
  #released = false;
  /** Withdraws the shared requests that are not granted yet. */
  readonly #waiting = new AbortController();
  readonly #releases: Release[] = [];
  readonly #held: Promise<unknown>[] = [];
  constructor(
    private readonly locks: LockManager,
    private readonly namespace: string,
    /** Drops the cache; called before another tab gets to write. */
    private readonly lost: () => void,
    private readonly limitMs = LET_GO_LIMIT_MS,
  ) {}
  get sole(): boolean {
    return this.#sole;
  }
  /** Fails when another tab does not let go in time; `release` has to follow even then. */
  async acquire(): Promise<void> {
    const alone = await this.#alone();
    if (this.#released) throw new DOMException("The saves were closed.", "AbortError");
    this.#sole = alone && !this.#stolen;
    if (this.#sole) return;
    this.#releaseAll();
    // Queued before the signal, so that no tab opened in between can start to cache.
    const shared = this.#hold({ mode: "shared", signal: this.#waiting.signal });
    const told = this.locks.request(this.#signal, { steal: true }, () => undefined);
    // A third tab may steal it in turn; the caching tab has been told by then.
    this.#held.push(told.catch(() => undefined));
    const timer = setTimeout(() => this.#waiting.abort(new SavesInUse()), this.limitMs);
    try {
      await shared;
    } catch (error) {
      this.#waiting.signal.throwIfAborted();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  /** Ends a wait for another tab; without one it changes nothing. */
  stopWaiting(): void {
    this.#waiting.abort(new DOMException("The saves were closed.", "AbortError"));
  }
  async release(): Promise<void> {
    this.#sole = false;
    this.#released = true;
    this.stopWaiting();
    this.#releaseAll();
    await Promise.all(this.#held);
  }
  get #signal(): string {
    return SaveDatabase.SignalPrefix + this.namespace;
  }
  /** Whether both locks were free. One that cannot be had means no more than that they were not. */
  #alone(): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const holding = this.locks.request(this.#signal, { ifAvailable: true }, async (lock) => {
        const alone = lock !== null && (await this.#hold({ ifAvailable: true }));
        resolve(alone);
        if (alone) await this.#untilReleased();
      });
      this.#held.push(
        holding.catch(() => {
          resolve(false);
          return this.#giveUp();
        }),
      );
    });
  }
  /** Another tab stole the signal. It is let in only after the cache is dropped. */
  async #giveUp(): Promise<void> {
    this.#stolen = true;
    if (!this.#sole) return;
    this.#sole = false;
    this.lost();
    const exclusive = this.#releases.splice(0);
    let refused = false;
    // Queued before the exclusive lock goes, so that no other tab can start to cache in between.
    this.#hold({ mode: "shared", signal: this.#waiting.signal }).catch(() => (refused = true));
    await this.locks.query().catch(() => (refused = true));
    // This tab still writes, so without a shared lock it has to keep the exclusive one.
    if (refused && !this.#released) this.#releases.push(...exclusive);
    else for (const release of exclusive) release();
  }
  #hold(options: LockOptions): Promise<boolean> {
    return new Promise<boolean>((resolve, reject) => {
      const holding = this.locks.request(
        SaveDatabase.CachePrefix + this.namespace,
        options,
        async (lock) => {
          const granted = lock !== null && !(options.ifAvailable && this.#stolen);
          resolve(granted);
          if (granted) await this.#untilReleased();
        },
      );
      this.#held.push(holding.catch(reject));
    });
  }
  #untilReleased(): Promise<void> {
    if (this.#released) return Promise.resolve();
    return new Promise((resolve) => this.#releases.push(resolve));
  }
  #releaseAll(): void {
    for (const release of this.#releases.splice(0)) release();
  }
}
