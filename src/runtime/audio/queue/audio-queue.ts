import type { GuestMemory } from "../../memory/guest-memory";
import { write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../../ios/objc/host";
import { IMA4Decoder } from "../codecs/ima4";
import { MPEG_FORMATS, openPacketDecoder } from "../codecs/mpeg-decoder";
import type { PacketDecoder } from "../codecs/mpeg-decoder";
import type { AudioContextSource, GuestCall, GuestHeap } from "../guest-host";
import { controlImports } from "./audio-queue-control";
import { bufferImports } from "./audio-queue-buffers";
import type { QueueContext, QueueImport } from "./audio-queue-buffers";
import {
  FORMAT_BYTES,
  IMA4,
  imaFormat,
  pcmCodec,
  queueFormat,
  validFormat,
} from "./audio-queue-format";
import { PacketStream } from "./audio-queue-packets";
import type { QueueFormat } from "./audio-queue-format";
import { newClock, pauseClock, resetClock, startClock } from "./audio-queue-timing";
import { notifyRunning, propertyImports } from "./audio-queue-properties";
import { discard, drained, QueueStatus, recycled, startNode, suspend } from "./audio-queue-state";
import type { AudioQueue } from "./audio-queue-state";

/** kAudioQueueParam_Volume, the only AudioQueue parameter output queues honor here. */
const VOLUME = 1;
const SCHEDULE_AHEAD = 0.12;
const Argument = { Format: 0, Callback: 1, User: 2, Output: 6 } as const;
const Parameter = { Value: 2 } as const;
const floatBits = new DataView(new ArrayBuffer(Float32Array.BYTES_PER_ELEMENT));

function newOutput(
  context: QueueContext,
  args: GuestArguments,
  next: () => number,
): number | Promise<number> {
  const { cpu, queues } = context;
  const output = args(Argument.Output);
  if (!args(Argument.Format) || !output) return QueueStatus.Invalid;
  write32(cpu, output, 0);
  const format = queueFormat(cpu.read(args(Argument.Format), FORMAT_BYTES));
  if (!validFormat(format)) return QueueStatus.Codec;
  const add = (packets: PacketDecoder | null): number => {
    if (!packets && !pcmCodec(format) && !imaFormat(format)) return QueueStatus.Codec;
    const id = next();
    queues.set(id, newQueue(id, format, packets, args));
    write32(cpu, output, id);
    return 0;
  };
  return MPEG_FORMATS.includes(format.id) ? openPacketDecoder(format).then(add) : add(null);
}

function newQueue(
  id: number,
  format: QueueFormat,
  packets: PacketDecoder | null,
  args: GuestArguments,
): AudioQueue {
  return {
    id,
    f: format,
    ima: format.id === IMA4 ? new IMA4Decoder(format.channels) : null,
    packets: packets && new PacketStream(packets),
    callback: args(Argument.Callback),
    user: args(Argument.User),
    buffers: new Map(),
    nodes: new Set(),
    items: [],
    ended: [],
    active: new Set(),
    scheduled: new Map(),
    volume: 1,
    started: false,
    announced: false,
    listeners: [],
    stopping: false,
    disposing: false,
    time: 0,
    clock: newClock(),
    output: undefined,
    offline: null,
    cookie: undefined,
    process: undefined,
  };
}

function parameterImports(context: QueueContext): Record<string, QueueImport> {
  const { cpu, queues } = context;
  return {
    _AudioQueueSetParameter: (args) => {
      const queue = queues.get(args(0));
      if (!queue || args(1) !== VOLUME) return QueueStatus.Invalid;
      floatBits.setUint32(0, args(Parameter.Value), true);
      const volume = floatBits.getFloat32(0, true);
      if (!Number.isFinite(volume)) return QueueStatus.Invalid;
      queue.volume = Math.max(0, Math.min(1, volume));
      if (queue.output) queue.output.gain.value = queue.volume;
      return 0;
    },
    _AudioQueueGetParameter: (args) => {
      const queue = queues.get(args(0));
      if (!queue || args(1) !== VOLUME) return QueueStatus.Invalid;
      if (args(Parameter.Value)) {
        floatBits.setFloat32(0, queue.volume, true);
        write32(cpu, args(Parameter.Value), floatBits.getUint32(0, true));
      }
      return 0;
    },
  };
}

/** Whether a queue that is to be disposed of has no more to play, or only a tail nobody will hear. */
function done(queue: AudioQueue, audio: AudioContextSource): boolean {
  const plays = queue.started && !queue.offline && audio()?.state === "running";
  return drained(queue) || (!queue.active.size && !plays);
}

/** Queues what the decoder still holds; the next buffer starts a new stream. */
function endStream(queue: AudioQueue): void {
  if (queue.packets) queue.items.push(...queue.packets.finish());
}

function transportImports(
  context: QueueContext,
  audio: AudioContextSource,
  dispose: (queue: AudioQueue) => void,
): Record<string, QueueImport> {
  const { queues } = context;
  const withQueue =
    (action: (queue: AudioQueue, args: GuestArguments) => number): QueueImport =>
    (args) => {
      const queue = queues.get(args(0));
      return queue ? action(queue, args) : QueueStatus.Invalid;
    };
  return {
    _AudioQueueStart: withQueue((queue) => {
      const current = audio();
      if (!queue.offline && (!current || current.state === "closed")) return QueueStatus.NoDevice;
      queue.started = true;
      queue.stopping = false;
      startClock(queue, current?.currentTime ?? 0);
      return 0;
    }),
    _AudioQueueStop: withQueue((queue, args) => {
      if (args(1)) {
        discard(queue);
        queue.started = false;
        resetClock(queue, undefined);
      } else {
        endStream(queue);
        queue.stopping = true;
        if (drained(queue)) queue.started = false;
      }
      return 0;
    }),
    _AudioQueuePause: withQueue((queue) => {
      pauseClock(queue, audio()?.currentTime ?? 0);
      suspend(queue);
      return 0;
    }),
    _AudioQueueFlush: withQueue((queue) => {
      endStream(queue);
      return 0;
    }),
    _AudioQueueDispose: withQueue((queue, args) => {
      if (!args(1)) endStream(queue);
      if (!args(1) && !done(queue, audio)) {
        queue.disposing = true;
        queue.stopping = true;
        return 0;
      }
      dispose(queue);
      return 0;
    }),
  };
}

/** The open queues and the clock they play by. */
export interface QueueRegistry {
  readonly open: ReadonlyMap<number, AudioQueue>;
  readonly audio: AudioContextSource;
}

export function audioQueues(
  cpu: GuestMemory,
  heap: GuestHeap,
  callGuest: GuestCall,
  audio: AudioContextSource,
) {
  const queues = new Map<number, AudioQueue>(),
    context: QueueContext = { cpu, heap, callGuest, queues },
    /** Each queue has a thread of its own on a device, so one that waits does not hold up the others. */
    serviced = new Set<AudioQueue>();
  let serial = 0;
  function dispose(queue: AudioQueue): void {
    queues.delete(queue.id);
    discard(queue);
    queue.packets?.close();
    queue.output?.disconnect();
    for (const pointer of queue.buffers.keys()) heap.free(pointer);
    queue.buffers.clear();
  }
  const funcs: Record<string, QueueImport> = {
    _AudioQueueNewOutput: (args) => newOutput(context, args, () => ++serial),
    ...bufferImports(context),
    ...controlImports(context, audio),
    ...parameterImports(context),
    ...propertyImports(context),
    ...transportImports(context, audio, dispose),
  };
  async function service(queue: AudioQueue): Promise<void> {
    // Another thread may stop the queue during a callback and enqueue the other buffers again.
    for (let item = queue.ended.shift(); item; item = queue.ended.shift())
      await recycled(callGuest, queue, item);
    if (!queues.has(queue.id)) return;
    if (queue.disposing && done(queue, audio)) return dispose(queue);
    if (queue.stopping && drained(queue) && queue.started) {
      queue.started = false;
      resetClock(queue, undefined);
    }
    await notifyRunning(callGuest, queue);
    if (!queue.started || queue.offline) return;
    const current = audio();
    if (!current || current.state !== "running") return;
    for (
      let item = queue.items[0];
      item && queue.time < current.currentTime + SCHEDULE_AHEAD;
      item = queue.items[0]
    ) {
      if (queue.process) {
        await queue.process(item);
        if (!queue.started) return;
        if (queue.items[0] !== item) continue;
      }
      queue.items.shift();
      startNode(queue, item, current);
    }
  }
  function pump(): Promise<void> | undefined {
    for (const queue of queues.values()) if (!serviced.has(queue)) return serviceAll();
    return undefined;
  }
  async function serviceAll(): Promise<void> {
    for (const queue of queues.values()) {
      if (serviced.has(queue)) continue;
      serviced.add(queue);
      try {
        await service(queue);
      } finally {
        serviced.delete(queue);
      }
    }
  }
  return {
    funcs,
    registry: { open: queues, audio } satisfies QueueRegistry,
    pump,
    close(): void {
      for (const queue of queues.values()) dispose(queue);
    },
  };
}
