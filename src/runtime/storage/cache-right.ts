import { SaveDatabase } from "./names";

type Release = () => void;

/**
 * Decides whether this tab may answer reads from memory. A caching tab holds the cache lock
 * exclusively. Any other tab must hold that lock too, shared, before it touches the saves: it steals
 * the signal lock, which tells the caching tab, and then waits. So nobody can write until the cache
 * is gone, and nobody can start one while a second tab is there.
 */
export class CacheRight {
  #sole = false;
  #stolen = false;
  #released = false;
  readonly #releases: Release[] = [];
  readonly #held: Promise<unknown>[] = [];
  constructor(
    private readonly locks: LockManager,
    private readonly namespace: string,
    /** Drops the cache; called before another tab gets to write. */
    private readonly lost: () => void,
  ) {}
  get sole(): boolean {
    return this.#sole;
  }
  async acquire(): Promise<void> {
    const signal = SaveDatabase.SignalPrefix + this.namespace;
    const alone = await new Promise<boolean>((resolve) => {
      const holding = this.locks.request(signal, { ifAvailable: true }, async (lock) => {
        const sole = lock !== null && (await this.#hold({ ifAvailable: true }));
        resolve(sole);
        if (sole) await this.#untilReleased();
      });
      this.#held.push(holding.catch(() => this.#giveUp()));
    });
    this.#sole = alone && !this.#stolen && !this.#released;
    if (this.#sole) return;
    this.#releaseAll();
    // Queued before the signal, so that no tab opened in between can start to cache.
    const shared = this.#hold({ mode: "shared" });
    // A third tab may steal it in turn; the caching tab has been told by then.
    await this.locks.request(signal, { steal: true }, () => undefined).catch(() => undefined);
    await shared;
  }
  async release(): Promise<void> {
    this.#sole = false;
    this.#released = true;
    this.#releaseAll();
    await Promise.all(this.#held);
  }
  /** Another tab stole the signal. It is let in only after the cache is dropped. */
  #giveUp(): void {
    this.#stolen = true;
    if (!this.#sole) return;
    this.#sole = false;
    this.lost();
    const releases = this.#releases.splice(0);
    // Queued before the exclusive lock goes, so that no other tab can start to cache in between.
    void this.#hold({ mode: "shared" });
    for (const release of releases) release();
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
