import type { TierStatistics } from "./tier-statistics";

/**
 * Counts executable functions that a flush dropped and that were needed again afterwards, and the
 * milliseconds spent translating them again: what dropping code in use costs.
 */
export class Refetches {
  readonly #dropped = new Set<number>();
  constructor(private readonly statistics: TierStatistics) {}
  dropped(starts: Iterable<number>): void {
    for (const start of starts) {
      this.#dropped.add(start);
      this.statistics.flushedFunctions++;
    }
  }
  /** Whether installing `start` now would translate dropped code again. */
  has(start: number): boolean {
    return this.#dropped.has(start);
  }
  installed(start: number, milliseconds = 0): void {
    if (!this.#dropped.delete(start)) return;
    this.statistics.refetchedFunctions++;
    this.statistics.refetchMs += milliseconds;
  }
}
