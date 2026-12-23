import { RunLoopMode } from "../../ios/foundation/ports";
import type { LoopSource } from "../../ios/foundation/loop-sources";
import type { LoopPlace } from "../../ios/objc/main-loop-source";
import type { AudioWork } from "../audio-threads";
import type { AudioContextSource, GuestCall } from "../guest-host";
import { notifyRunning } from "./audio-queue-properties";
import { drained, recycled, startNode } from "./audio-queue-state";
import type { AudioQueue } from "./audio-queue-state";
import { resetClock } from "./audio-queue-timing";
import { calling, type CallbackHost } from "./queue-callbacks";

const SCHEDULE_AHEAD = 0.12;
/** The part of it that is left when the thread has to schedule more, if nothing else woke it before. */
const LATEST = 0.5;
const MILLISECONDS_PER_SECOND = 1000;

/** The run loops whose apps asked to hear of their buffers there. */
export interface QueueLoops {
  readonly belongs: LoopPlace;
  readonly text: (pointer: number) => string;
}
interface ServiceHost extends CallbackHost {
  readonly callGuest: GuestCall;
  readonly audio: AudioContextSource;
  readonly dispose: (queue: AudioQueue) => void;
}

/** Plays the open queues and gives the app its buffers back, on their threads and run loops. */
export class QueueService {
  constructor(private readonly host: ServiceHost) {}
  /** Whether a queue that is to be disposed of has no more to play, or only a tail nobody will hear. */
  done(queue: AudioQueue): boolean {
    const plays = queue.started && !queue.offline && this.#output() !== undefined;
    return drained(queue) || (!queue.active.size && !plays);
  }
  /** What the queue's own thread does. */
  work(queue: AudioQueue): AudioWork {
    return {
      ready: () =>
        (!queue.loop && untold(queue)) ||
        this.#disposable(queue, 0) ||
        this.#stops(queue) ||
        this.#feeds(queue) !== undefined,
      until: () => {
        const output = queue.items.length && queue.started ? this.#output() : undefined;
        if (!output) return Infinity;
        const spare = queue.time - output.currentTime - SCHEDULE_AHEAD * LATEST;
        return performance.now() + spare * MILLISECONDS_PER_SECOND;
      },
      run: () => calling(this.host, queue, () => this.#run(queue)),
    };
  }
  /** The callbacks of queues that have a run loop for them. */
  loopSource(belongs: LoopPlace): LoopSource {
    const { queues } = this.host;
    const on = (loop: number, mode: string) =>
      [...queues.values()].filter((queue) => queue.loop && belongs(queue.loop, loop, mode));
    const ready = (loop: number, mode: string) =>
      queues.size > 0 && on(loop, mode).some((queue) => untold(queue));
    return {
      ready,
      pump: (loop, mode) => ready(loop, mode) && this.#tellAll(on(loop, mode)),
      waiting: (loop, mode) => queues.size > 0 && on(loop, mode).length > 0,
      pending: () => [...queues.values()].filter((queue) => queue.loop && queue.started).length,
    };
  }
  async #tellAll(queues: readonly AudioQueue[]): Promise<boolean> {
    // The callbacks of one may dispose of the next.
    for (const queue of queues)
      if (this.host.queues.has(queue.id) && untold(queue))
        await calling(this.host, queue, () => this.#tell(queue));
    return true;
  }
  /** The output, if it plays. */
  #output(): AudioContext | undefined {
    const output = this.host.audio();
    return output?.state === "running" ? output : undefined;
  }
  /** Whether a queue can be disposed of, with no more than the `own` thread in its callbacks. */
  #disposable(queue: AudioQueue, own: number): boolean {
    return queue.disposing && queue.calling.length <= own && this.done(queue);
  }
  /** Whether all that a queue was to play before it stops is over. */
  #stops(queue: AudioQueue): boolean {
    return queue.stopping && !queue.disposing && queue.started && drained(queue);
  }
  /** The output that needs the next item of the queue. */
  #feeds(queue: AudioQueue): AudioContext | undefined {
    if (!queue.started || queue.offline || !queue.items.length) return undefined;
    const output = this.#output();
    return output && queue.time < output.currentTime + SCHEDULE_AHEAD ? output : undefined;
  }
  async #tell(queue: AudioQueue): Promise<void> {
    const { callGuest, queues } = this.host;
    // Another thread may stop the queue during a callback and enqueue the other buffers again.
    for (let item = queue.ended.shift(); item; item = queue.ended.shift())
      await recycled(callGuest, queue, item);
    await notifyRunning(callGuest, queue, () => queues.has(queue.id));
  }
  async #run(queue: AudioQueue): Promise<void> {
    const { queues, dispose } = this.host;
    if (!queue.loop) await this.#tell(queue);
    if (!queues.has(queue.id)) return;
    if (this.#disposable(queue, 1)) {
      dispose(queue);
      return;
    }
    if (this.#stops(queue)) {
      queue.started = false;
      resetClock(queue, undefined);
      if (!queue.loop) await this.#tell(queue);
    }
    for (let output = this.#feeds(queue); output; output = this.#feeds(queue)) {
      const [item] = queue.items;
      if (!item) return;
      if (queue.process) {
        await queue.process(item);
        if (!queue.started) return;
        if (queue.items[0] !== item) continue;
      }
      queue.items.shift();
      startNode(queue, item, output);
    }
  }
}
/** Whether the app has yet to hear of a buffer that ended, or that the queue started or stopped. */
const untold = (queue: AudioQueue): boolean =>
  queue.ended.length > 0 || queue.announced !== queue.started;

/** The run loop and mode an app named for a queue's callbacks; without a loop they have a thread. */
export const callbackLoop = (loop: number, mode: string | undefined): AudioQueue["loop"] =>
  loop ? { loop, modes: new Set([mode ?? RunLoopMode.Common]) } : undefined;
