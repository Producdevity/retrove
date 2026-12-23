import { write32 } from "../../memory/guest-memory";
import { THREAD_PORT_BASE } from "../libc/mach/constants";
import type { GuestArguments } from "../objc/host";
import type { ThreadTable } from "./thread-table";
import { asWait, KernReturn, type ThreadCpu, type ThreadWait } from "./thread-types";
import { endingBy } from "./timed-wait";

const MS_PER_SECOND = 1000;
const NS_PER_MS = 1e6;
const NS_PER_SECOND = 1e9;
const Arg = { Second: 2, Third: 3 } as const;

interface Waiter {
  readonly thread: number;
  woken: boolean;
}
class Semaphore {
  readonly #waiters: Waiter[] = [];
  #alive = true;
  constructor(private value: number) {}
  destroy(): void {
    this.#alive = false;
  }
  signal(): void {
    if (!this.wake()) this.value++;
  }
  /** Wakes the thread that waits longest, or the given one; false when it does not wait. */
  wake(thread?: number): boolean {
    const waiter = this.#waiters.find((w) => !w.woken && (!thread || w.thread === thread));
    if (waiter) waiter.woken = true;
    return waiter !== undefined;
  }
  wakeAll(): void {
    for (const waiter of this.#waiters) waiter.woken = true;
  }
  wait(thread: number, deadline = Infinity): number | ThreadWait {
    if (this.value > 0) {
      this.value--;
      return 0;
    }
    const waiter: Waiter = { thread, woken: false };
    this.#waiters.push(waiter);
    const leave = (status: number): number => {
      this.#waiters.splice(this.#waiters.indexOf(waiter), 1);
      return status;
    };
    const poll = (): number | undefined => {
      if (waiter.woken) return leave(0);
      if (!this.#alive) return leave(KernReturn.Terminated);
      return performance.now() >= deadline ? leave(KernReturn.TimedOut) : undefined;
    };
    return asWait(endingBy(poll, deadline), () => leave(waiter.woken ? 0 : KernReturn.Aborted));
  }
}

/** Mach semaphores. */
export function semaphoreImports(cpu: ThreadCpu, table: ThreadTable) {
  const semaphores = new Map<number, Semaphore>();
  let nextSemaphore = 1;
  const on =
    (use: (semaphore: Semaphore, a: GuestArguments) => number | ThreadWait) =>
    (a: GuestArguments): number | ThreadWait => {
      const semaphore = semaphores.get(a(0));
      return semaphore ? use(semaphore, a) : KernReturn.InvalidArgument;
    };
  /** Waits, for at most the mach_timespec_t passed from argument `limit` on. */
  const wait = (semaphore: Semaphore, a: GuestArguments, limit?: number): number | ThreadWait => {
    const { id } = table.current;
    if (limit === undefined) return semaphore.wait(id);
    const nanoseconds = a(limit + 1);
    if (nanoseconds >= NS_PER_SECOND) return KernReturn.InvalidArgument;
    const ms = a(limit) * MS_PER_SECOND + nanoseconds / NS_PER_MS;
    return semaphore.wait(id, performance.now() + ms);
  };
  const signalThenWait = (limit?: number) =>
    on((semaphore, a) => {
      const signaled = semaphores.get(a(1));
      if (!signaled) return KernReturn.InvalidArgument;
      signaled.signal();
      return wait(semaphore, a, limit);
    });
  return {
    _semaphore_create: (a: GuestArguments) => {
      const value = a(Arg.Third) | 0;
      if (value < 0) return KernReturn.InvalidArgument;
      const key = nextSemaphore++;
      semaphores.set(key, new Semaphore(value));
      write32(cpu, a(1), key);
      return 0;
    },
    _semaphore_destroy: (a: GuestArguments) => {
      const semaphore = semaphores.get(a(1));
      if (!semaphore) return KernReturn.InvalidArgument;
      semaphore.destroy();
      semaphores.delete(a(1));
      return 0;
    },
    _semaphore_signal: on((semaphore) => {
      semaphore.signal();
      return 0;
    }),
    _semaphore_signal_all: on((semaphore) => {
      semaphore.wakeAll();
      return 0;
    }),
    _semaphore_signal_thread: on((semaphore, a) => {
      const port = a(1);
      return semaphore.wake(port && port - THREAD_PORT_BASE) ? 0 : KernReturn.NotWaiting;
    }),
    _semaphore_wait: on((semaphore, a) => wait(semaphore, a)),
    _semaphore_timedwait: on((semaphore, a) => wait(semaphore, a, 1)),
    _semaphore_wait_signal: signalThenWait(),
    _semaphore_timedwait_signal: signalThenWait(Arg.Second),
  };
}
