import type { WaitPoll } from "./thread-types";

/** Marks a wait that ends at the performance.now() time `until`, if nothing else ends it before. */
export function endingBy<T extends WaitPoll>(poll: T, until = Infinity): T {
  return Object.assign(poll, { until });
}
/** The performance.now() time of a Date.now() time. */
export const wallTime = (at: number): number => performance.now() + at - Date.now();
