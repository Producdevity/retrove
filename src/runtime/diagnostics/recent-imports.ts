const RECENT_IMPORTS = 12;
const HEXADECIMAL = 16;

interface ImportSite {
  gate: number;
  symbol: string;
  /** The guest return address. */
  lr: number;
  thread: number;
}

/** The last import call sites; text is made only when a report asks, as imports run far more often. */
export class RecentImports {
  readonly #sites: ImportSite[] = [];
  #recorded = 0;
  #latest: ImportSite | undefined;
  /** Notes a call; a repeat of the latest one from the same place adds nothing. */
  record(gate: number, symbol: string, lr: number, thread: number): void {
    const latest = this.#latest;
    if (latest && latest.gate === gate && latest.lr === lr && latest.thread === thread) return;
    const index = this.#recorded++ % RECENT_IMPORTS;
    let site = this.#sites[index];
    if (site) {
      site.gate = gate;
      site.symbol = symbol;
      site.lr = lr;
      site.thread = thread;
    } else this.#sites[index] = site = { gate, symbol, lr, thread };
    this.#latest = site;
  }
  /** The call sites, oldest first. */
  snapshot(): string[] {
    const oldest = this.#recorded % Math.max(1, this.#sites.length);
    return [...this.#sites.slice(oldest), ...this.#sites.slice(0, oldest)].map(
      ({ symbol, lr, thread }) =>
        `${symbol} ← 0x${lr.toString(HEXADECIMAL)} (thread ${String(thread)})`,
    );
  }
}
