import { read32, write32 } from "../../memory/guest-memory";
import { tag } from "../files/audio-file-format";
import type { GuestCall } from "../guest-host";
import type { QueueContext, QueueImport } from "./audio-queue-buffers";
import { QueueStatus, type AudioQueue } from "./audio-queue-state";

const PropertyId = { Cookie: tag("aqmc"), IsRunning: tag("aqrn") } as const;
const Property = { Queue: 0, Id: 1, Data: 2, Size: 3 } as const;
const Listener = { Callback: 2, User: 3 } as const;
const WORD_BYTES = 4;
const INPUT_QUEUE = 6;

export function propertyImports({ cpu, queues }: QueueContext): Record<string, QueueImport> {
  return {
    // No microphone is available, as on a device without one.
    _AudioQueueNewInput: (args) => {
      if (args(INPUT_QUEUE)) write32(cpu, args(INPUT_QUEUE), 0);
      return QueueStatus.NoDevice;
    },
    _AudioQueueSetProperty: (args) => {
      const queue = queues.get(args(Property.Queue));
      if (!queue) return QueueStatus.Invalid;
      if (args(Property.Id) !== PropertyId.Cookie) return QueueStatus.BadProperty;
      queue.cookie = cpu.read(args(Property.Data), args(Property.Size));
      return 0;
    },
    _AudioQueueGetProperty: (args) => {
      const queue = queues.get(args(Property.Queue));
      if (!queue) return QueueStatus.Invalid;
      if (args(Property.Id) !== PropertyId.IsRunning) return QueueStatus.BadProperty;
      const [data, size] = [args(Property.Data), args(Property.Size)];
      if (!data || !size || read32(cpu, size) < WORD_BYTES) return QueueStatus.BadPropertySize;
      write32(cpu, data, Number(queue.started));
      write32(cpu, size, WORD_BYTES);
      return 0;
    },
    _AudioQueueAddPropertyListener: (args) => {
      const queue = queues.get(args(Property.Queue));
      if (!queue) return QueueStatus.Invalid;
      queue.listeners.push({
        property: args(Property.Id),
        callback: args(Listener.Callback),
        user: args(Listener.User),
      });
      return 0;
    },
    _AudioQueueRemovePropertyListener: (args) => {
      const queue = queues.get(args(Property.Queue));
      if (!queue) return QueueStatus.Invalid;
      queue.listeners = queue.listeners.filter(
        ({ property, callback, user }) =>
          property !== args(Property.Id) ||
          callback !== args(Listener.Callback) ||
          user !== args(Listener.User),
      );
      return 0;
    },
  };
}
/** Tells IsRunning listeners once about each start or stop. */
export async function notifyRunning(callGuest: GuestCall, queue: AudioQueue): Promise<void> {
  if (queue.announced === queue.started) return;
  queue.announced = queue.started;
  for (const { property, callback, user } of [...queue.listeners])
    if (property === PropertyId.IsRunning) await callGuest(callback, [user, queue.id, property]);
}
