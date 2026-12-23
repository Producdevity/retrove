import { WORD_BYTES } from "../abi/scalars";
import { Argument } from "../objc/host";
import { GuestMutexes, MutexError, MutexLayout, MutexType, type MutexWait } from "../threads/mutex";
import { deadlineOf, successful, type LockHost } from "./locks";
import { endingBy, wallTime } from "../threads/timed-wait";

interface Waiter {
  signaled: boolean;
}
const CONDITION = "NSCondition";
const CONDITION_LOCK = "NSConditionLock";
const MUTEX_OFFSET = WORD_BYTES;
const CONDITION_OFFSET = MUTEX_OFFSET + MutexLayout.Bytes;
const NO_DEADLINE = Infinity;

/** NSCondition and NSConditionLock over the guest mutexes; waiting threads are rescheduled, never spun. */
export function installConditionLocks(host: LockHost): void {
  const mutexes = new GuestMutexes(host);
  const names = new Map<number, string>();
  const naming = (name: string) => {
    host.method(name, false, "name", (self) => {
      const value = names.get(self);
      return value === undefined ? 0 : host.string(value);
    });
    host.method(name, false, "setName:", (self, args) => {
      const value = args(Argument.First);
      if (value) names.set(self, host.text(value));
      else names.delete(self);
    });
    host.method(name, false, "dealloc", (self) => {
      const result = mutexes.destroy(self + MUTEX_OFFSET);
      if (result !== MutexError.Invalid) successful(result);
      names.delete(self);
      host.destroy(self);
    });
  };
  installCondition(host, mutexes);
  installConditionLock(host, mutexes);
  naming(CONDITION);
  naming(CONDITION_LOCK);
}

function installCondition(host: LockHost, mutexes: GuestMutexes): void {
  const queues = new Map<number, Waiter[]>();
  const queue = (self: number): Waiter[] => {
    let waiters = queues.get(self);
    if (!waiters) queues.set(self, (waiters = []));
    return waiters;
  };
  host.hostClass(CONDITION, "NSObject", MUTEX_OFFSET + MutexLayout.Bytes);
  host.method(CONDITION, false, "init", (self) => {
    successful(mutexes.initialize(self + MUTEX_OFFSET, MutexType.Normal));
    return self;
  });
  host.waitMethod(CONDITION, "lock", (self) => lockWait(host, mutexes, self + MUTEX_OFFSET));
  host.method(CONDITION, false, "unlock", (self) =>
    successful(mutexes.unlock(self + MUTEX_OFFSET, host.currentThread())),
  );
  /** Releases the lock and parks until signalled or the deadline; the result is YES when signalled. */
  const park = (self: number, deadline: number): number | MutexWait => {
    const mutex = self + MUTEX_OFFSET;
    const thread = host.currentThread();
    if (!mutexes.ownsOnce(mutex, thread)) return 0;
    const waiter: Waiter = { signaled: false };
    const waiters = queue(self);
    waiters.push(waiter);
    mutexes.unlock(mutex, thread);
    const wait = () => {
      if (!waiter.signaled && Date.now() < deadline) return undefined;
      if (mutexes.take(mutex, thread) === undefined) return undefined;
      waiters.splice(waiters.indexOf(waiter), 1);
      return Number(waiter.signaled);
    };
    return { wait: endingBy(wait, wallTime(deadline)) };
  };
  host.waitMethod(CONDITION, "wait", (self) => park(self, NO_DEADLINE));
  host.waitMethod(CONDITION, "waitUntilDate:", async (self, args) =>
    park(self, await deadlineOf(host, args(Argument.First))),
  );
  host.method(CONDITION, false, "signal", (self) => {
    const waiter = queue(self).find((candidate) => !candidate.signaled);
    if (waiter) waiter.signaled = true;
  });
  host.method(CONDITION, false, "broadcast", (self) => {
    for (const waiter of queue(self)) waiter.signaled = true;
  });
}

function lockWait(host: LockHost, mutexes: GuestMutexes, mutex: number): number | MutexWait {
  const result = mutexes.lock(mutex, host.currentThread(), false);
  if (typeof result === "number") return successful(result);
  return {
    wait() {
      const value = result.wait();
      return value === undefined ? undefined : successful(value);
    },
  };
}

function installConditionLock(host: LockHost, mutexes: GuestMutexes): void {
  host.hostClass(CONDITION_LOCK, "NSObject", CONDITION_OFFSET + WORD_BYTES);
  const initialize = (self: number, condition: number): number => {
    successful(mutexes.initialize(self + MUTEX_OFFSET, MutexType.Normal));
    host.write(self + CONDITION_OFFSET, condition);
    return self;
  };
  host.method(CONDITION_LOCK, false, "init", (self) => initialize(self, 0));
  host.method(CONDITION_LOCK, false, "initWithCondition:", (self, args) =>
    initialize(self, args(Argument.First)),
  );
  host.method(CONDITION_LOCK, false, "condition", (self) => host.read(self + CONDITION_OFFSET));
  host.waitMethod(CONDITION_LOCK, "lock", (self) => lockWait(host, mutexes, self + MUTEX_OFFSET));
  host.method(CONDITION_LOCK, false, "unlock", (self) =>
    successful(mutexes.unlock(self + MUTEX_OFFSET, host.currentThread())),
  );
  host.method(CONDITION_LOCK, false, "unlockWithCondition:", (self, args) => {
    const result = mutexes.unlock(self + MUTEX_OFFSET, host.currentThread());
    if (result === 0) host.write(self + CONDITION_OFFSET, args(Argument.First));
    return successful(result);
  });
  /** Takes the lock when free and, if a condition is given, only when it holds; otherwise releases it again. */
  const attempt = (self: number, condition: number | undefined): boolean => {
    const thread = host.currentThread();
    if (mutexes.take(self + MUTEX_OFFSET, thread) !== 0) return false;
    if (condition === undefined || host.read(self + CONDITION_OFFSET) === condition) return true;
    mutexes.unlock(self + MUTEX_OFFSET, thread);
    return false;
  };
  const acquire = (self: number, condition: number | undefined, deadline: number) => {
    const wait = () => {
      if (attempt(self, condition)) return 1;
      return Date.now() >= deadline ? 0 : undefined;
    };
    return wait() ?? { wait: endingBy(wait, wallTime(deadline)) };
  };
  host.method(CONDITION_LOCK, false, "tryLock", (self) => Number(attempt(self, undefined)));
  host.method(CONDITION_LOCK, false, "tryLockWhenCondition:", (self, args) =>
    Number(attempt(self, args(Argument.First))),
  );
  host.waitMethod(CONDITION_LOCK, "lockWhenCondition:", (self, args) => {
    const taken = acquire(self, args(Argument.First), NO_DEADLINE);
    return typeof taken === "number"
      ? 0
      : { wait: () => (taken.wait() === undefined ? undefined : 0) };
  });
  host.waitMethod(CONDITION_LOCK, "lockBeforeDate:", async (self, args) =>
    acquire(self, undefined, await deadlineOf(host, args(Argument.First))),
  );
  host.waitMethod(CONDITION_LOCK, "lockWhenCondition:beforeDate:", async (self, args) =>
    acquire(self, args(Argument.First), await deadlineOf(host, args(Argument.Second))),
  );
}
