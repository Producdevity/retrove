import { read32, write32 } from "../../memory/guest-memory";
import { tag } from "../files/audio-file-format";
import type { GuestCall } from "../guest-host";
import type { QueueContext, QueueImport } from "./audio-queue-buffers";
import { formatBytes } from "./audio-queue-format";
import { QueueStatus, type AudioQueue } from "./audio-queue-state";

const PropertyId = {
  Cookie: tag("aqmc"),
  IsRunning: tag("aqrn"),
  StreamDescription: tag("aqft"),
} as const;
const Property = { Queue: 0, Id: 1, Data: 2, Size: 3 } as const;
const Listener = { Callback: 2, User: 3 } as const;
const WORD_BYTES = 4;
const INPUT_QUEUE = 6;

const wordBytes = (value: number) => {
  const bytes = new Uint8Array(WORD_BYTES);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
};

/** The value of a readable queue property, or undefined when the queue has none by that id. */
function propertyBytes(queue: AudioQueue, id: number): Uint8Array | undefined {
  if (id === PropertyId.IsRunning) return wordBytes(Number(queue.started));
  if (id === PropertyId.StreamDescription) return formatBytes(queue.f);
  if (id === PropertyId.Cookie) return queue.cookie;
  return undefined;
}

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
      const cookie = cpu.read(args(Property.Data), args(Property.Size));
      if (queue.packets && !queue.packets.configure(cookie)) return QueueStatus.BadPropertyValue;
      queue.cookie = cookie;
      return 0;
    },
    _AudioQueueGetPropertySize: (args) => {
      const queue = queues.get(args(Property.Queue)),
        size = queue && propertyBytes(queue, args(Property.Id))?.length;
      if (!queue) return QueueStatus.Invalid;
      if (size === undefined) return QueueStatus.BadProperty;
      if (!args(Property.Data)) return QueueStatus.Invalid;
      write32(cpu, args(Property.Data), size);
      return 0;
    },
    _AudioQueueGetProperty: (args) => {
      const queue = queues.get(args(Property.Queue));
      if (!queue) return QueueStatus.Invalid;
      const value = propertyBytes(queue, args(Property.Id)),
        [data, size] = [args(Property.Data), args(Property.Size)];
      if (!value) return QueueStatus.BadProperty;
      if (!data || !size || read32(cpu, size) < value.length) return QueueStatus.BadPropertySize;
      cpu.write(data, value);
      write32(cpu, size, value.length);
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
export async function notifyRunning(
  callGuest: GuestCall,
  queue: AudioQueue,
  open: () => boolean,
): Promise<void> {
  if (!open() || queue.announced === queue.started) return;
  queue.announced = queue.started;
  for (const listener of [...queue.listeners]) {
    const { property, callback, user } = listener;
    // An earlier one may have removed it, or disposed of the queue.
    if (property === PropertyId.IsRunning && open() && queue.listeners.includes(listener))
      await callGuest(callback, [user, queue.id, property]);
  }
}
