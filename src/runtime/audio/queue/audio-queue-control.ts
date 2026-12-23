import { write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../../ios/objc/host";
import type { AudioContextSource } from "../guest-host";
import { enqueueBuffer } from "./audio-queue-buffers";
import type { QueueContext, QueueImport } from "./audio-queue-buffers";
import { flush, QueueStatus, recycled } from "./audio-queue-state";
import type { AudioQueue } from "./audio-queue-state";
import { calling } from "./queue-callbacks";
import {
  playedFrames,
  nextStartFrames,
  readStamp,
  resetClock,
  writeStamp,
} from "./audio-queue-timing";

const Enqueue = {
  PacketCount: 2,
  Packets: 3,
  TrimStart: 4,
  TrimEnd: 5,
  Start: 8,
  ActualStart: 9,
} as const;
const Prime = { Request: 1, Prepared: 2 } as const;
const Time = { Timeline: 1, Stamp: 2, Discontinuity: 3 } as const;
const FIRST_TIMELINE = 1;

function frameCount(queue: AudioQueue): number {
  let frames = 0;
  for (const item of [...queue.scheduled.values(), ...queue.items])
    frames += item.frames - item.pos / queue.f.channels;
  return frames;
}

/** The buffer, timeline and clock functions beyond plain enqueue, start and stop. */
export function controlImports(
  context: QueueContext,
  audio: AudioContextSource,
): Record<string, QueueImport> {
  const { cpu, queues, callGuest } = context,
    timelines = new Map<number, number>();
  let serial = FIRST_TIMELINE;
  const now = (): number | undefined => audio()?.currentTime;
  const withQueue =
    (action: (queue: AudioQueue, args: GuestArguments) => number | Promise<number>): QueueImport =>
    (args) => {
      const queue = queues.get(args(0));
      return queue ? action(queue, args) : QueueStatus.Invalid;
    };
  return {
    _AudioQueueEnqueueBufferWithParameters: withQueue((queue, args) => {
      const stamp = args(Enqueue.Start),
        startFrame = stamp ? readStamp(cpu, stamp) : undefined,
        actual = args(Enqueue.ActualStart),
        packets = { count: args(Enqueue.PacketCount), descriptions: args(Enqueue.Packets) },
        at = nextStartFrames(queue, now());
      const status = enqueueBuffer(context, queue, args(1), packets, {
        trimStart: args(Enqueue.TrimStart),
        trimEnd: args(Enqueue.TrimEnd),
        startFrame,
        now: now(),
      });
      if (status === 0 && actual) writeStamp(cpu, actual, Math.max(at, startFrame ?? 0));
      return status;
    }),
    _AudioQueuePrime: withQueue((queue, args) => {
      const queued = frameCount(queue),
        wanted = args(Prime.Request),
        prepared = Math.floor(wanted ? Math.min(wanted, queued) : queued);
      if (args(Prime.Prepared)) write32(cpu, args(Prime.Prepared), prepared);
      return 0;
    }),
    _AudioQueueReset: withQueue(async (queue) => {
      flush(queue);
      resetClock(queue, queue.started ? now() : undefined);
      return calling(context, queue, async () => {
        // A callback, or another thread meanwhile, may stop the queue or dispose of it.
        for (let item = queue.flushed.shift(); item; item = queue.flushed.shift())
          await recycled(callGuest, queue, item);
        return 0;
      });
    }),
    _AudioQueueGetCurrentTime: withQueue((queue, args) => {
      const { clock } = queue;
      if (!args(Time.Stamp)) return QueueStatus.Invalid;
      if (args(Time.Timeline) && !timelines.has(args(Time.Timeline))) return QueueStatus.Invalid;
      if (!queue.started && !clock.paused) return QueueStatus.Running;
      writeStamp(cpu, args(Time.Stamp), Math.floor(playedFrames(queue, now() ?? 0)));
      if (args(Time.Discontinuity)) write32(cpu, args(Time.Discontinuity), 0);
      return 0;
    }),
    _AudioQueueCreateTimeline: withQueue((_, args) => {
      if (!args(Time.Timeline)) return QueueStatus.Invalid;
      timelines.set(serial, args(0));
      write32(cpu, args(Time.Timeline), serial++);
      return 0;
    }),
    _AudioQueueDisposeTimeline: withQueue((_, args) =>
      timelines.delete(args(Time.Timeline)) ? 0 : QueueStatus.Invalid,
    ),
  };
}
