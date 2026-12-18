import type { GuestImport } from "./guest-imports";

interface Lock {
  readonly owner: number;
  count: number;
}

/** Recursive per-FILE locks across guest threads: flockfile waits while another thread holds one. */
export function streamLockImports(threadID: () => number): Record<string, GuestImport> {
  const locks = new Map<number, Lock>();
  const acquire = (stream: number, thread: number): boolean => {
    const lock = locks.get(stream);
    if (!lock) {
      locks.set(stream, { owner: thread, count: 1 });
      return true;
    }
    if (lock.owner !== thread) return false;
    lock.count++;
    return true;
  };
  return {
    _flockfile: (a) => {
      const stream = a(0),
        thread = threadID();
      if (acquire(stream, thread)) return;
      return { wait: () => (acquire(stream, thread) ? 0 : undefined) };
    },
    _ftrylockfile: (a) => (acquire(a(0), threadID()) ? 0 : 1),
    _funlockfile: (a) => {
      const lock = locks.get(a(0));
      if (!lock || lock.owner !== threadID()) return;
      if (--lock.count === 0) locks.delete(a(0));
    },
  };
}
