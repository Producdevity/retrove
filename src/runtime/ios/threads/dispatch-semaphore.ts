import { DispatchObject } from "./dispatch-objects";

/** What dispatch_semaphore_wait and dispatch_group_wait return when the timeout passed. */
export const TIMED_OUT = 49;
export type Clock = () => bigint;
/** Polls a blocked wait: undefined while it still waits, otherwise the result. */
export type WaitPoll = () => number | undefined;

/** Whether `due` (an uptime in nanoseconds, undefined for forever) has passed. */
export const passed = (due: bigint | undefined, clock: Clock): boolean =>
  due !== undefined && clock() >= due;

interface Waiter {
  granted: boolean;
}

/** A counting semaphore whose waiters are woken in the order they arrived. */
export class DispatchSemaphore extends DispatchObject {
  #value: number;
  readonly #waiters: Waiter[] = [];
  constructor(handle: number, value: number) {
    super(handle);
    this.#value = value;
  }
  /** The result at once, or a poll for a wait that has to block. */
  wait(due: bigint | undefined, clock: Clock): number | WaitPoll {
    if (this.#value > 0) {
      this.#value--;
      return 0;
    }
    if (passed(due, clock)) return TIMED_OUT;
    const waiter: Waiter = { granted: false };
    this.#waiters.push(waiter);
    return () => {
      if (waiter.granted) return 0;
      if (!passed(due, clock)) return undefined;
      this.#waiters.splice(this.#waiters.indexOf(waiter), 1);
      return TIMED_OUT;
    };
  }
  /** Returns whether a waiting thread was woken. */
  signal(): boolean {
    const waiter = this.#waiters.shift();
    if (!waiter) {
      this.#value++;
      return false;
    }
    waiter.granted = true;
    return true;
  }
}

/** The poll of a group wait that ends once `empty` holds. */
export function groupWait(
  empty: () => boolean,
  due: bigint | undefined,
  clock: Clock,
): number | WaitPoll {
  if (empty()) return 0;
  if (passed(due, clock)) return TIMED_OUT;
  return () => {
    if (empty()) return 0;
    return passed(due, clock) ? TIMED_OUT : undefined;
  };
}
