import type { GuestMemory } from "../../memory/guest-memory";
import { read32, write32 } from "../../memory/guest-memory";
import type { GuestArguments, HostWait } from "../../ios/objc/host";
import type { GuestCall } from "../guest-host";
import { DESCRIPTION_BYTES, describedPackets } from "../packet-descriptions";
import {
  decodeSamples,
  pcmCodec,
  queueFormat,
  validFormat,
  FORMAT_BYTES,
} from "./audio-queue-format";
import { QueueStatus, recycled } from "./audio-queue-state";
import type { Kept } from "./audio-queue-packets";
import { nextStartFrames } from "./audio-queue-timing";
import { calling, type CallbackHost } from "./queue-callbacks";
import type { AudioQueue, QueueBuffer, QueueItem } from "./audio-queue-state";

export type QueueResult = number | HostWait;
export type QueueImport = (args: GuestArguments) => QueueResult | Promise<QueueResult>;
export interface QueueContext extends CallbackHost {
  cpu: GuestMemory;
  callGuest: GuestCall;
  queues: Map<number, AudioQueue>;
}

const Header = {
  Capacity: 0,
  Data: 4,
  Length: 8,
  Descriptions: 16,
  DescriptionsAt: 20,
  DescriptionCount: 24,
  Size: 28,
} as const;
const AllocateArgument = { Capacity: 1, Count: 2, Output: 2, DescribedOutput: 3 } as const;
const EnqueueArgument = { Count: 2, Descriptions: 3 } as const;
const RenderArgument = { Buffer: 2, Frames: 3 } as const;
const BUFFER_SLACK = 3;
const WORD_BYTES = 4;
const BYTE_BITS = 8;

function allocate(context: QueueContext, args: GuestArguments, described: boolean): number {
  const { cpu, heap, queues } = context;
  const queue = queues.get(args(0)),
    capacity = args(AllocateArgument.Capacity),
    count = described ? args(AllocateArgument.Count) : 0,
    output = args(described ? AllocateArgument.DescribedOutput : AllocateArgument.Output);
  if (!queue || !capacity || !output) return QueueStatus.Invalid;
  const pointer = heap.zero(Header.Size + capacity + BUFFER_SLACK + count * DESCRIPTION_BYTES);
  if (!pointer) return QueueStatus.Memory;
  const data = pointer + Header.Size,
    desc = count ? Math.ceil((data + capacity) / WORD_BYTES) * WORD_BYTES : 0;
  write32(cpu, pointer + Header.Capacity, capacity);
  write32(cpu, pointer + Header.Data, data);
  write32(cpu, pointer + Header.Descriptions, count);
  write32(cpu, pointer + Header.DescriptionsAt, desc);
  queue.buffers.set(pointer, { cap: capacity, data, desc, descriptions: count });
  write32(cpu, output, pointer);
  return 0;
}

export interface Placement {
  trimStart: number;
  trimEnd: number;
  /** Timeline frame the audio should begin at, when the caller names one. */
  startFrame: number | undefined;
  now: number | undefined;
}
const IMMEDIATE: Placement = { trimStart: 0, trimEnd: 0, startFrame: undefined, now: undefined };
const MAX_PADDING_SECONDS = 60;

/** The packet descriptions a caller names; without any, those of the buffer count. */
export interface PacketList {
  readonly count: number;
  readonly descriptions: number;
}

/** The packets of a buffer, or undefined when nothing says where they are. */
function bufferPackets(
  { cpu }: QueueContext,
  pointer: number,
  buffer: QueueBuffer,
  given: PacketList,
  bytes: Uint8Array,
): Uint8Array[] | undefined {
  if (given.count && given.descriptions)
    return describedPackets(cpu, given.descriptions, given.count, bytes);
  const count = read32(cpu, pointer + Header.DescriptionCount);
  return count && buffer.desc && count <= buffer.descriptions
    ? describedPackets(cpu, buffer.desc, count, bytes)
    : undefined;
}

/** The items for `kept` of samples that are decoded already. */
function sampleItem(queue: AudioQueue, p: number, decoded: Float32Array, kept: Kept): QueueItem {
  const { channels } = queue.f,
    samples = new Float32Array((kept.silence + kept.frames) * channels);
  samples.set(
    decoded.subarray(kept.start * channels, (kept.start + kept.frames) * channels),
    kept.silence * channels,
  );
  return { p, frames: kept.silence + kept.frames, last: true, pos: 0, samples: () => samples };
}

/** Queues a buffer. PCM and IMA4 are decoded now, packets when they are due. */
export function enqueueBuffer(
  context: QueueContext,
  queue: AudioQueue | undefined,
  pointer: number,
  given: PacketList,
  placement: Placement = IMMEDIATE,
): number {
  const buffer = queue?.buffers.get(pointer);
  if (!queue || !buffer) return QueueStatus.InvalidBuffer;
  if (performance.now() < queue.haltedUntil) return QueueStatus.EnqueueDuringReset;
  if (queue.active.has(pointer)) return QueueStatus.AlreadyEnqueued;
  const length = read32(context.cpu, pointer + Header.Length);
  if (!length) return QueueStatus.EmptyBuffer;
  if (length > buffer.cap) return QueueStatus.Invalid;
  const bytes = context.cpu.read(buffer.data, length),
    packets = queue.packets && bufferPackets(context, pointer, buffer, given, bytes),
    decoded = queue.packets ? null : decodeSamples(queue.f, bytes, queue.ima);
  if (queue.packets && !packets) return QueueStatus.Invalid;
  if (!packets && !decoded?.length) return QueueStatus.Codec;
  const total =
      packets && queue.packets
        ? packets.length * queue.packets.packetFrames
        : (decoded?.length ?? 0) / queue.f.channels,
    frames = total - placement.trimStart - placement.trimEnd;
  if (frames <= 0) return QueueStatus.EmptyBuffer;
  const next = nextStartFrames(queue, placement.now),
    padding = placement.startFrame === undefined ? 0 : Math.round(placement.startFrame) - next,
    silence = Math.max(0, Math.min(padding, queue.f.rate * MAX_PADDING_SECONDS)),
    kept = { start: placement.trimStart, frames, silence };
  if (packets && queue.packets) {
    queue.items.push(...queue.packets.items(pointer, packets, kept));
  } else if (decoded) queue.items.push(sampleItem(queue, pointer, decoded, kept));
  queue.active.add(pointer);
  queue.clock.enqueued += silence + frames;
  return 0;
}

function setOfflineFormat(context: QueueContext, args: GuestArguments): number {
  const queue = context.queues.get(args(0));
  if (!queue) return QueueStatus.Invalid;
  if (queue.started) return QueueStatus.Running;
  if (!args(1)) {
    queue.offline = null;
    return 0;
  }
  const format = queueFormat(context.cpu.read(args(1), FORMAT_BYTES)),
    codec = pcmCodec(format);
  if (
    !validFormat(format) ||
    !codec ||
    format.channels !== queue.f.channels ||
    format.rate !== queue.f.rate
  )
    return QueueStatus.Codec;
  queue.offline = { format, codec };
  return 0;
}

function offlineRender(context: QueueContext, args: GuestArguments): number | Promise<number> {
  const queue = context.queues.get(args(0)),
    pointer = args(RenderArgument.Buffer),
    buffer = queue?.buffers.get(pointer),
    frames = args(RenderArgument.Frames);
  if (!queue?.offline) return QueueStatus.NotOffline;
  if (!buffer) return QueueStatus.InvalidBuffer;
  const { offline } = queue,
    bytes = frames * offline.format.frameBytes;
  if (bytes > buffer.cap || queue.active.has(pointer)) return QueueStatus.Invalid;
  if (!queue.started && frames) return QueueStatus.Running;
  return calling(context, queue, async () => {
    const rendered = await renderOffline(context, queue, offline, frames);
    if (rendered.length) context.cpu.write(buffer.data, rendered);
    write32(context.cpu, pointer + Header.Length, rendered.length);
    return 0;
  });
}
/** The next `frames` of the queue in its offline format, or as many as there are. */
async function renderOffline(
  { callGuest }: QueueContext,
  queue: AudioQueue,
  { format, codec }: NonNullable<AudioQueue["offline"]>,
  frames: number,
): Promise<Uint8Array> {
  const output = new Uint8Array(frames * format.frameBytes),
    view = new DataView(output.buffer),
    wanted = frames * format.channels;
  let written = 0;
  for (let item = queue.items[0]; written < wanted && item; item = queue.items[0]) {
    await queue.process?.(item);
    // The app may have stopped the queue or disposed of it.
    if (queue.items[0] !== item) continue;
    const samples = item.samples(),
      end = Math.min(samples.length, item.pos + wanted - written);
    while (item.pos < end)
      codec.set(view, (written++ * format.bits) / BYTE_BITS, samples[item.pos++] ?? 0);
    if (item.pos === samples.length) {
      queue.items.shift();
      await recycled(callGuest, queue, item);
    }
  }
  return output.subarray(0, (written * format.bits) / BYTE_BITS);
}

export function bufferImports(context: QueueContext): Record<string, QueueImport> {
  const { heap, queues } = context;
  return {
    _AudioQueueAllocateBuffer: (args) => allocate(context, args, false),
    _AudioQueueAllocateBufferWithPacketDescriptions: (args) => allocate(context, args, true),
    _AudioQueueSetOfflineRenderFormat: (args) => setOfflineFormat(context, args),
    _AudioQueueEnqueueBuffer: (args) =>
      enqueueBuffer(context, queues.get(args(0)), args(1), {
        count: args(EnqueueArgument.Count),
        descriptions: args(EnqueueArgument.Descriptions),
      }),
    _AudioQueueFreeBuffer: (args) => {
      const queue = queues.get(args(0)),
        pointer = args(1);
      if (!queue) return QueueStatus.Invalid;
      if (!queue.buffers.has(pointer)) return QueueStatus.InvalidBuffer;
      if (queue.active.has(pointer)) return QueueStatus.BufferInQueue;
      queue.buffers.delete(pointer);
      heap.free(pointer);
      return 0;
    },
    _AudioQueueOfflineRender: (args) => offlineRender(context, args),
  };
}
