type Release = (pointer: number) => Promise<unknown>;

/**
 * Puts a pointer that is already copied or retained in a slot, and releases the one it replaces.
 * What waits for a copy must do so before the call: from the read to the write no thread runs.
 */
export async function swapHeld<Name extends PropertyKey>(
  slots: Record<Name, number>,
  name: Name,
  next: number,
  release: Release,
): Promise<void> {
  const old = slots[name];
  slots[name] = next;
  if (old) await release(old);
}
/** The same for a map, which has no entry for nil. */
export async function swapEntry<Key>(
  entries: Map<Key, number>,
  key: Key,
  next: number,
  release: Release,
): Promise<void> {
  const old = entries.get(key);
  if (next) entries.set(key, next);
  else entries.delete(key);
  if (old) await release(old);
}
