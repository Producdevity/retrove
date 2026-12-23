import { compareExchange32, store32 } from "../../memory/guest-atomics";
import { read32, write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../objc/host";
import { GuestMutexes, MutexType } from "./mutex";
import type { SyncAttributes } from "./sync-attributes";
import type { ThreadTable } from "./thread-table";
import { asWait, ThreadError, type ThreadCpu } from "./thread-types";
import { endingBy, wallTime } from "./timed-wait";

const WORD_BYTES = 4;
const MS_PER_SECOND = 1000;
const NS_PER_MS = 1e6;
const US_PER_MS = 1000;
const NS_PER_SECOND = 1e9;
/** The guest reads whole milliseconds, so a deadline it adds up can lie almost one too early. */
const CLOCK_STEP_MS = 1;
const Arg = { Third: 2 } as const;
interface Waiter {
  signaled: boolean;
}

export function guestMutexes(cpu: ThreadCpu): GuestMutexes {
  return new GuestMutexes({
    read: (p) => read32(cpu, p),
    write: (p, value) => write32(cpu, p, value),
    compareExchange: (p, expected, value) => compareExchange32(cpu, p, expected, value),
    store: (p, value) => store32(cpu, p, value),
  });
}

/** pthread mutexes; attributes come from `attributes`. */
export function mutexImports(
  table: ThreadTable,
  mutexes: GuestMutexes,
  attributes: SyncAttributes,
) {
  return {
    _pthread_mutex_init: (a: GuestArguments) => {
      const type = a(1) ? attributes.mutexType(a(1)) : MutexType.Normal;
      if (type === undefined) return ThreadError.Invalid;
      return mutexes.initialize(a(0), type);
    },
    _pthread_mutex_destroy: (a: GuestArguments) => mutexes.destroy(a(0)),
    _pthread_mutex_lock: (a: GuestArguments) => mutexes.lock(a(0), table.current.id, false),
    _pthread_mutex_trylock: (a: GuestArguments) => mutexes.lock(a(0), table.current.id, true),
    _pthread_mutex_unlock: (a: GuestArguments) => mutexes.unlock(a(0), table.current.id),
  };
}

/** pthread condition variables over the guest mutexes. */
export function conditionImports(
  cpu: ThreadCpu,
  table: ThreadTable,
  mutexes: GuestMutexes,
  attributes: SyncAttributes,
) {
  const conditions = new Map<number, Waiter[]>();
  const cond = (p: number): Waiter[] => {
    let waiters = conditions.get(p);
    if (!waiters) conditions.set(p, (waiters = []));
    return waiters;
  };
  /** The timespec at `t` in milliseconds, or undefined when it is not one. */
  const timespec = (t: number): number | undefined => {
    const ns = read32(cpu, t + WORD_BYTES);
    if (ns >= NS_PER_SECOND) return undefined;
    return (read32(cpu, t) | 0) * MS_PER_SECOND + ns / NS_PER_MS;
  };
  const absolute = (t: number): number | undefined => {
    const deadline = timespec(t);
    return deadline && (deadline > Date.now() ? deadline + CLOCK_STEP_MS : deadline);
  };
  const relative = (t: number): number | undefined => {
    const left = timespec(t);
    return left === undefined ? undefined : Date.now() + left;
  };
  const waitCond = (a: GuestArguments, until?: (timespec: number) => number | undefined) => {
    const q = cond(a(0)),
      pointer = a(1),
      id = table.current.id;
    if (!mutexes.ownsOnce(pointer, id)) return ThreadError.Invalid;
    const deadline = until ? until(a(Arg.Third)) : Infinity;
    if (deadline === undefined) return ThreadError.Invalid;
    const waiter: Waiter = { signaled: false };
    q.push(waiter);
    mutexes.unlock(pointer, id);
    const poll = () => {
      if (!waiter.signaled && Date.now() < deadline) return undefined;
      if (mutexes.take(pointer, id) === undefined) return undefined;
      q.splice(q.indexOf(waiter), 1);
      return waiter.signaled ? 0 : ThreadError.TimedOut;
    };
    return asWait(endingBy(poll, wallTime(deadline)));
  };
  return {
    _pthread_cond_init: (a: GuestArguments) => {
      if (a(1) && !attributes.hasCondition(a(1))) return ThreadError.Invalid;
      conditions.set(a(0), []);
      return 0;
    },
    _pthread_cond_destroy: (a: GuestArguments) => {
      if (cond(a(0)).length) return ThreadError.Busy;
      conditions.delete(a(0));
      return 0;
    },
    _pthread_cond_wait: (a: GuestArguments) => waitCond(a),
    _pthread_cond_timedwait: (a: GuestArguments) => waitCond(a, absolute),
    _pthread_cond_timedwait_relative_np: (a: GuestArguments) => waitCond(a, relative),
    _pthread_cond_signal: (a: GuestArguments) => {
      const w = cond(a(0)).find((x) => !x.signaled);
      if (w) w.signaled = true;
      return 0;
    },
    _pthread_cond_broadcast: (a: GuestArguments) => {
      for (const w of cond(a(0))) w.signaled = true;
      return 0;
    },
  };
}

/** Sleeps for `ms`; a signal ends that early with what `woken` makes of the time that was left. */
function sleepFor(ms: number, woken: (left: number) => number) {
  const at = performance.now() + ms;
  return asWait(
    endingBy(() => (performance.now() >= at ? 0 : undefined), at),
    () => woken(Math.max(0, at - performance.now())),
  );
}
/** usleep, nanosleep and sleep block only the calling guest thread. */
export function sleepImports(cpu: ThreadCpu) {
  return {
    _usleep: (a: GuestArguments) => sleepFor(a(0) / US_PER_MS, () => -1),
    _nanosleep: (a: GuestArguments) => {
      const remaining = a(1);
      const leave = (left: number, status: number): number => {
        if (!remaining) return status;
        write32(cpu, remaining, Math.floor(left / MS_PER_SECOND));
        write32(cpu, remaining + WORD_BYTES, Math.floor((left % MS_PER_SECOND) * NS_PER_MS));
        return status;
      };
      leave(0, 0);
      const ms = read32(cpu, a(0)) * MS_PER_SECOND + read32(cpu, a(0) + WORD_BYTES) / NS_PER_MS;
      return sleepFor(ms, (left) => leave(left, -1));
    },
    _sleep: (a: GuestArguments) =>
      sleepFor(a(0) * MS_PER_SECOND, (left) => Math.ceil(left / MS_PER_SECOND)),
  };
}
