import { ErrorCode } from "../constants";
import { CoreDataError } from "../errors";
import type { SaveSet } from "./cells";
import type { StoreFile } from "./file";
import type { StoreState } from "./state";

/** How long a save waits for the app's own SQLite connections to the file. */
const LOCK_LIMIT_MS = 5000;

async function waitForLocks(files: readonly StoreFile[]): Promise<void> {
  const until = performance.now() + LOCK_LIMIT_MS;
  for (;;) {
    const busy = files.find((file) => file.busy);
    if (!busy || performance.now() >= until) return;
    await busy.unlocked(until);
  }
}
/** Runs `work` on files and stores what it did, or leaves every one as it was. */
export async function change(files: readonly StoreFile[], work: () => void): Promise<void> {
  await waitForLocks(files);
  // One store in memory only needs the transaction it writes in.
  const plain = files.length === 1 && !files[0]?.lasting,
    before = plain
      ? []
      : files.map((file) => ({ file, image: file.database.image(), stored: file.stored }));
  const restore = (): void => {
    for (const { file, image, stored } of before) file.restore(image, stored);
  };
  try {
    work();
  } catch (failure) {
    restore();
    throw failure;
  }
  const locks = files.map((file) => file.lock());
  try {
    await Promise.all(files.map((file) => file.flush()));
    for (const unlock of locks) unlock();
  } catch (failure) {
    for (const unlock of locks) unlock();
    restore();
    const reason = failure instanceof Error ? failure.message : String(failure);
    throw new CoreDataError(ErrorCode.FileWrite, `Failed to write the store: ${reason}`);
  }
}
/** Writes a save to all of its stores, or leaves every one as it was. */
export async function commit(changes: ReadonlyMap<StoreState, SaveSet>): Promise<void> {
  if (!changes.size) return;
  await change([...new Set([...changes.keys()].map((store) => store.file))], () => {
    for (const [store, set] of changes) store.save(set);
  });
  for (const store of changes.keys()) store.metadataStored();
}
