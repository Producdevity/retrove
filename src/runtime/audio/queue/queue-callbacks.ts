import type { HostWait } from "../../ios/objc/host";
import { CALLBACK_WAIT_MS, onceIdle, type AudioThreads } from "../audio-threads";
import type { GuestHeap } from "../guest-host";
import type { AudioQueue } from "./audio-queue-state";

export interface CallbackHost {
  readonly heap: GuestHeap;
  readonly queues: ReadonlyMap<number, AudioQueue>;
  readonly threads: AudioThreads;
}

function freeBuffers(heap: GuestHeap, queue: AudioQueue): void {
  for (const pointer of queue.buffers.keys()) heap.free(pointer);
  queue.buffers.clear();
}
/** Frees the buffers of a queue that is no longer open, unless a callback may still use them. */
export function freeDisposed({ heap }: CallbackHost, queue: AudioQueue): void {
  if (!queue.calling.length) freeBuffers(heap, queue);
}
/** Runs what calls the app for `queue` on the current thread. */
export async function calling<T>(
  host: CallbackHost,
  queue: AudioQueue,
  run: () => Promise<T>,
): Promise<T> {
  const thread = host.threads.current();
  queue.calling.push(thread);
  try {
    return await run();
  } finally {
    queue.calling.splice(queue.calling.indexOf(thread), 1);
    if (!host.queues.has(queue.id)) freeDisposed(host, queue);
  }
}
/**
 * Success, once no other thread is in a callback of the queue or one has been for too long. The
 * queue takes no buffer meanwhile.
 */
export function afterCallbacks({ threads }: CallbackHost, queue: AudioQueue): number | HostWait {
  const self = threads.current(),
    others = () => queue.calling.some((thread) => thread !== self);
  if (!others()) return 0;
  const until = performance.now() + CALLBACK_WAIT_MS;
  queue.haltedUntil = until;
  return onceIdle(
    () => {
      const busy = others();
      if (!busy) queue.haltedUntil = 0;
      return busy;
    },
    until,
    0,
  );
}
