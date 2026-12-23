import type { Eventually } from "../libc/files/eventually";

/** Part of a run-loop turn: a promise when it has to wait, else nothing. */
export type Pump<T = undefined> = (turn: T) => Promise<unknown> | undefined;

async function resume<T>(
  pending: Promise<unknown>,
  rest: readonly Pump<T>[],
  turn: T,
): Promise<void> {
  await pending;
  for (const pump of rest) {
    const waits = pump(turn);
    if (waits) await waits;
  }
}
/** Runs the pumps one after another; makes no promise as long as none of them has to wait. */
export function inOrder(pumps: readonly Pump[]): Promise<void> | undefined;
export function inOrder<T>(pumps: readonly Pump<T>[], turn: T): Promise<void> | undefined;
export function inOrder<T>(
  pumps: readonly Pump<T | undefined>[],
  turn?: T,
): Promise<void> | undefined {
  for (let at = 0; at < pumps.length; at++) {
    const pending = pumps[at]?.(turn);
    if (pending) return resume(pending, pumps.slice(at + 1), turn);
  }
  return undefined;
}
/** What to wait for, if there is anything. */
export function unsettled(value: Eventually<unknown>): Promise<unknown> | undefined {
  return value instanceof Promise ? value : undefined;
}
