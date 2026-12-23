import { abortOpen, pageWrites } from "./page-writes";

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Storage request failed."));
  });
}

export interface TransactionOptions {
  readonly durability?: IDBTransactionDurability;
  /** The page visit that a write belongs to; the present one unless given. */
  readonly visit?: number;
  /** Called as the transaction ends, before anything that waits for it goes on. */
  readonly ended?: (committed: boolean) => void;
}
export async function transaction<T>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  operation: (transaction: IDBTransaction) => Promise<T>,
  { durability = "strict", visit, ended }: TransactionOptions = {},
): Promise<T> {
  const tx =
    mode === "readwrite"
      ? pageWrites.begin(db, stores, durability, visit)
      : db.transaction(stores, mode, { durability });
  const finished = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => {
      ended?.(true);
      resolve();
    };
    tx.onerror = tx.onabort = () => {
      ended?.(false);
      reject(tx.error ?? new Error("The storage transaction was interrupted."));
    };
  });
  const completion = finished.then(
    () => ({ ok: true as const }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  try {
    const result = await operation(tx);
    const outcome = await completion;
    if (!outcome.ok) throw outcome.error;
    return result;
  } catch (error) {
    abortOpen(tx);
    await completion;
    throw pageWrites.interruption(tx) ?? error;
  }
}
