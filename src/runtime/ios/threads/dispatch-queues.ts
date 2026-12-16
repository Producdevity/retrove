import type { GuestHeap } from "../libc/guest-imports";

const QUEUE_BYTES = 4;
export const QueuePriority = { Default: 0, High: 2, Low: -2, Background: -0x8000 } as const;
const PRIORITIES = [
  QueuePriority.Default,
  QueuePriority.High,
  QueuePriority.Low,
  QueuePriority.Background,
];
const MAIN_QUEUE = "__dispatch_main_q";

export type DispatchHeap = Pick<GuestHeap, "zero" | "alloc" | "free">;
export interface Job {
  readonly block: number;
  readonly waiting?: boolean;
  done?: boolean;
}

/** The guest handles of the main and global queues, and the blocks waiting for the main thread. */
export class DispatchQueues {
  readonly main: number;
  readonly global = new Map<number, number>();
  readonly data: Map<string, number>;
  readonly ids: Set<number>;
  readonly current = new Map<number, number>();
  readonly pending: Job[] = [];
  polling = false;
  constructor(heap: DispatchHeap) {
    this.main = heap.zero(QUEUE_BYTES);
    for (const priority of PRIORITIES) this.global.set(priority, heap.zero(QUEUE_BYTES));
    this.data = new Map([[MAIN_QUEUE, this.main]]);
    this.ids = new Set([this.main, ...this.global.values()]);
  }
}
