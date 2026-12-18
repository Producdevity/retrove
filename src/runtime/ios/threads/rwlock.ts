import { read32, write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../objc/host";
import type { ThreadTable } from "./thread-table";
import { asWait, ProcessShared, ThreadError, type ThreadCpu } from "./thread-types";

/** Darwin's _PTHREAD_RWLOCK_SIG_init: the static initializer and the signature of a live lock. */
const RWLOCK_SIGNATURE = 0x2da8b3b4;
const DESTROYED = 0;
const NO_THREAD = 0;

interface Lock {
  /** Read locks held per thread. */
  readonly readers: Map<number, number>;
  writer: number;
  waitingWriters: number;
}

/** pthread read-write locks; state lives in the host, the signature word in guest memory. */
export function rwlockImports(cpu: ThreadCpu, table: ThreadTable, attributes: RwlockAttributes) {
  const locks = new Map<number, Lock>();
  const find = (pointer: number): Lock | undefined => {
    if (!pointer || read32(cpu, pointer) !== RWLOCK_SIGNATURE) return undefined;
    let lock = locks.get(pointer);
    if (!lock)
      locks.set(pointer, (lock = { readers: new Map(), writer: NO_THREAD, waitingWriters: 0 }));
    return lock;
  };
  const held = (lock: Lock): boolean => lock.writer !== NO_THREAD || lock.readers.size > 0;
  const takeRead = (lock: Lock, thread: number): boolean => {
    const nested = lock.readers.has(thread);
    if (lock.writer !== NO_THREAD || (lock.waitingWriters > 0 && !nested)) return false;
    lock.readers.set(thread, (lock.readers.get(thread) ?? 0) + 1);
    return true;
  };
  const takeWrite = (lock: Lock, thread: number): boolean => {
    if (held(lock)) return false;
    lock.writer = thread;
    return true;
  };
  const readLock = (a: GuestArguments, tryOnly: boolean) => {
    const lock = find(a(0)),
      thread = table.current.id;
    if (!lock) return ThreadError.Invalid;
    if (lock.writer === thread) return tryOnly ? ThreadError.Busy : ThreadError.Deadlock;
    if (takeRead(lock, thread)) return 0;
    return tryOnly ? ThreadError.Busy : asWait(() => (takeRead(lock, thread) ? 0 : undefined));
  };
  const writeLock = (a: GuestArguments, tryOnly: boolean) => {
    const lock = find(a(0)),
      thread = table.current.id;
    if (!lock) return ThreadError.Invalid;
    if (!tryOnly && (lock.writer === thread || lock.readers.has(thread)))
      return ThreadError.Deadlock;
    if (takeWrite(lock, thread)) return 0;
    if (tryOnly) return ThreadError.Busy;
    lock.waitingWriters++;
    return asWait(() => {
      if (!takeWrite(lock, thread)) return undefined;
      lock.waitingWriters--;
      return 0;
    });
  };
  return {
    _pthread_rwlock_init: (a: GuestArguments) => {
      if (!a(0) || (a(1) && !attributes.has(a(1)))) return ThreadError.Invalid;
      locks.delete(a(0));
      write32(cpu, a(0), RWLOCK_SIGNATURE);
      return 0;
    },
    _pthread_rwlock_destroy: (a: GuestArguments) => {
      const lock = find(a(0));
      if (!lock) return ThreadError.Invalid;
      if (held(lock) || lock.waitingWriters) return ThreadError.Busy;
      locks.delete(a(0));
      write32(cpu, a(0), DESTROYED);
      return 0;
    },
    _pthread_rwlock_rdlock: (a: GuestArguments) => readLock(a, false),
    _pthread_rwlock_tryrdlock: (a: GuestArguments) => readLock(a, true),
    _pthread_rwlock_wrlock: (a: GuestArguments) => writeLock(a, false),
    _pthread_rwlock_trywrlock: (a: GuestArguments) => writeLock(a, true),
    _pthread_rwlock_unlock: (a: GuestArguments) => {
      const lock = find(a(0)),
        thread = table.current.id;
      if (!lock) return ThreadError.Invalid;
      if (lock.writer === thread) lock.writer = NO_THREAD;
      else {
        const count = lock.readers.get(thread);
        if (!count) return ThreadError.Permission;
        if (count > 1) lock.readers.set(thread, count - 1);
        else lock.readers.delete(thread);
      }
      return 0;
    },
  };
}

/** pthread_rwlockattr_t: only the process-shared flag exists. */
export class RwlockAttributes {
  readonly #values = new Map<number, number>();
  has(pointer: number): boolean {
    return this.#values.has(pointer);
  }
  imports(cpu: ThreadCpu) {
    const attributes = this.#values;
    const attribute = (pointer: number): number | undefined => attributes.get(pointer);
    return {
      _pthread_rwlockattr_init: (a: GuestArguments) => {
        attributes.set(a(0), ProcessShared.Private);
        return 0;
      },
      _pthread_rwlockattr_destroy: (a: GuestArguments) =>
        attributes.delete(a(0)) ? 0 : ThreadError.Invalid,
      _pthread_rwlockattr_getpshared: (a: GuestArguments) => {
        const value = attribute(a(0));
        if (value === undefined || !a(1)) return ThreadError.Invalid;
        write32(cpu, a(1), value);
        return 0;
      },
      _pthread_rwlockattr_setpshared: (a: GuestArguments) => {
        if (
          attribute(a(0)) === undefined ||
          (a(1) !== ProcessShared.Private && a(1) !== ProcessShared.Shared)
        )
          return ThreadError.Invalid;
        attributes.set(a(0), a(1));
        return 0;
      },
    };
  }
}
