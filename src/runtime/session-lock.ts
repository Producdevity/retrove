import { LOCKS_UNSUPPORTED, withStorageUse } from "../storage/coordination";
import type { ApplicationId } from "../domain/application";
export const SESSION_LOCK_PREFIX = "retrove.session:";
export async function withApplicationSession<T>(
  id: ApplicationId,
  operation: () => Promise<T>,
  locks: LockManager = navigator.locks,
): Promise<T> {
  if (!locks) throw new Error(LOCKS_UNSUPPORTED);
  return withStorageUse(
    () =>
      locks.request(SESSION_LOCK_PREFIX + id, { ifAvailable: true }, (lock) => {
        if (!lock)
          throw new Error(
            "This app is in use in another Retrove window. Close that window and try again.",
          );
        return operation();
      }),
    locks,
  );
}

export function withIdleApplications<T>(
  ids: readonly ApplicationId[],
  operation: () => Promise<T>,
  locks: LockManager = navigator.locks,
): Promise<T> {
  const sorted = [...new Set(ids)].sort();
  const acquire = (index: number): Promise<T> => {
    const id = sorted[index];
    if (id === undefined) return operation();
    return locks.request(SESSION_LOCK_PREFIX + id, { ifAvailable: true }, (lock) => {
      if (!lock)
        throw new Error(
          "An app is in use in another Retrove window. Close that window and try again.",
        );
      return acquire(index + 1);
    });
  };
  return acquire(0);
}
