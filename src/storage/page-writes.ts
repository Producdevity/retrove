/** Also what an ended page raises elsewhere, so no failure caused by leaving counts as a crash. */
const ABORTED = "AbortError";
const interrupted = (): DOMException =>
  new DOMException("The page was closed before this was saved. Try again.", ABORTED);

/** Aborts a transaction, unless it is already committing or over. */
export function abortOpen(transaction: IDBTransaction): boolean {
  try {
    transaction.abort();
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === "InvalidStateError") return false;
    throw error;
  }
}

/**
 * The writes a page has open. Safari may never end one that is open when its page goes away, and
 * the next page's transactions then wait for it, so leaving aborts them and allows no new ones.
 */
export class PageWrites {
  readonly #open = new Set<IDBTransaction>();
  readonly #interrupted = new WeakMap<IDBTransaction, DOMException>();
  #left = false;
  /** Without a page, as in a worker, writes are never interrupted. */
  constructor(page?: EventTarget) {
    page?.addEventListener("pagehide", () => this.#leave());
    // The back/forward cache can bring the page back.
    page?.addEventListener("pageshow", () => {
      this.#left = false;
    });
  }
  begin(
    db: IDBDatabase,
    stores: string[],
    durability: IDBTransactionDurability = "default",
  ): IDBTransaction {
    if (this.#left) throw interrupted();
    const transaction = db.transaction(stores, "readwrite", { durability }),
      ended = (): void => void this.#open.delete(transaction);
    this.#open.add(transaction);
    transaction.addEventListener("complete", ended);
    transaction.addEventListener("abort", ended);
    return transaction;
  }
  /** The error of a write that leaving the page aborted. */
  interruption(transaction: IDBTransaction): DOMException | undefined {
    return this.#interrupted.get(transaction);
  }
  #leave(): void {
    this.#left = true;
    for (const transaction of this.#open)
      if (abortOpen(transaction)) this.#interrupted.set(transaction, interrupted());
  }
}

export const pageWrites = new PageWrites(typeof window === "undefined" ? undefined : window);
