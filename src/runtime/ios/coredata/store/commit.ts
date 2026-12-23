import type { SaveSet } from "./cells";
import type { StoreState } from "./state";

/** Writes a save to all of its stores, or leaves every one as it was. */
export async function commit(changes: ReadonlyMap<StoreState, SaveSet>): Promise<void> {
  const files = [...new Set([...changes.keys()].map((store) => store.file))],
    lasting = files.some((file) => file.path !== undefined);
  // One store in memory only needs the transaction it writes in.
  const before = lasting || changes.size > 1 ? files.map((file) => file.database.image()) : [];
  let begun = 0;
  try {
    for (const [store, set] of changes) store.save(set);
    for (const file of files) {
      begun++;
      await file.flush();
    }
  } catch (failure) {
    for (const [index, image] of before.entries()) files[index]?.restore(image);
    // The write that failed may have left part of a file. Should this fail too, the next save does it.
    for (const file of files.slice(0, begun)) await file.flush().catch(() => undefined);
    throw failure;
  }
}
