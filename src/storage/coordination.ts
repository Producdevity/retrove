export const LOCKS_UNSUPPORTED =
  "This browser does not support the storage locks that Retrove needs. Update the browser and try again.";
const STORAGE_LOCK = "retrove.storage";
export function withStorageUse<T>(
  operation: () => Promise<T>,
  locks: LockManager = navigator.locks,
): Promise<T> {
  if (!locks) throw new Error(LOCKS_UNSUPPORTED);
  return locks.request(STORAGE_LOCK, { mode: "shared" }, operation);
}
export function withStorageMaintenance<T>(
  operation: () => Promise<T>,
  locks: LockManager = navigator.locks,
): Promise<T> {
  if (!locks) throw new Error(LOCKS_UNSUPPORTED);
  return locks.request(STORAGE_LOCK, { ifAvailable: true }, (lock) => {
    if (!lock)
      throw new Error(
        "Storage is in use by an open app or an import. Close open apps, wait for imports to finish and try again.",
      );
    return operation();
  });
}
