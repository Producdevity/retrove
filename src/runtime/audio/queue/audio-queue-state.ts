import type { IMA4Decoder } from "../codecs/ima4";
import type { AudioThread } from "../audio-threads";
import type { GuestCall } from "../guest-host";
import type { PacketStream } from "./audio-queue-packets";
import type { PcmCodec, QueueFormat } from "./audio-queue-format";
import type { QueueClock } from "./audio-queue-timing";

export const QueueStatus = {
  Memory: -108,
  Invalid: -66682,
  Codec: -66673,
  InvalidBuffer: -66687,
  BufferInQueue: -66679,
  Running: -66678,
  AlreadyEnqueued: -66666,
  EmptyBuffer: -66686,
  NoDevice: -66680,
  BadProperty: -66684,
  BadPropertySize: -66683,
  BadPropertyValue: -66675,
  NotOffline: -66626,
  EnqueueDuringReset: -66632,
} as const;
const SCHEDULE_DELAY = 0.003;

export interface QueueBuffer {
  cap: number;
  data: number;
  desc: number;
  /** Packet descriptions there is room for at `desc`. */
  descriptions: number;
}
export interface QueueItem {
  p: number;
  readonly frames: number;
  /** Whether the guest gets the buffer back after this item, which may be one part of it. */
  readonly last: boolean;
  pos: number;
  /** Interleaved samples. Packets are decoded by the first call, which has to follow the queue. */
  samples(): Float32Array;
}
export interface QueueListener {
  readonly property: number;
  readonly callback: number;
  readonly user: number;
}
export interface AudioQueue {
  id: number;
  f: QueueFormat;
  ima: IMA4Decoder | null;
  /** The decoder of a queue for MP3 or AAC packets. */
  packets: PacketStream | null;
  callback: number;
  user: number;
  buffers: Map<number, QueueBuffer>;
  nodes: Set<AudioBufferSourceNode>;
  items: QueueItem[];
  ended: QueueItem[];
  /** The buffers a reset has yet to give back. */
  flushed: QueueItem[];
  active: Set<number>;
  scheduled: Map<AudioBufferSourceNode, QueueItem>;
  volume: number;
  started: boolean;
  /** The running state the listeners last heard. */
  announced: boolean;
  listeners: QueueListener[];
  stopping: boolean;
  disposing: boolean;
  time: number;
  clock: QueueClock;
  output: GainNode | undefined;
  offline: { format: QueueFormat; codec: PcmCodec } | null;
  cookie: Uint8Array | undefined;
  /** Runs a processing tap on the samples of the item that is next to play. */
  process: ((item: QueueItem) => Promise<void>) | undefined;
  /** The run loop and modes its callbacks come on, instead of its thread. */
  loop: { readonly loop: number; readonly modes: ReadonlySet<string> } | undefined;
  /** The thread that plays it, from its first start on. */
  thread: AudioThread | undefined;
  /** The threads in its callbacks, each as often as it is in one. */
  calling: number[];
  /** Until when a call that stopped it may wait for a callback; it takes no buffer before. */
  haltedUntil: number;
}

export async function recycled(callGuest: GuestCall, queue: AudioQueue, item: QueueItem) {
  if (!item.last || !queue.buffers.has(item.p)) return;
  queue.active.delete(item.p);
  if (queue.callback) await callGuest(queue.callback, [queue.user, queue.id, item.p]);
}

/** Whether everything queued has played and every buffer is back with the guest. */
export const drained = (queue: AudioQueue): boolean =>
  !queue.active.size && !queue.items.length && !queue.scheduled.size;

function stopNodes(queue: AudioQueue): void {
  for (const node of queue.nodes) {
    node.onended = null;
    node.stop();
    node.disconnect();
  }
  queue.nodes.clear();
  queue.scheduled.clear();
}

export function discard(queue: AudioQueue): void {
  stopNodes(queue);
  queue.items = [];
  queue.ended = [];
  queue.flushed = [];
  queue.active.clear();
  queue.time = 0;
  queue.packets?.restart();
}

/** Empties the queue but for the buffers it held, which are to go back to the app. */
export function flush(queue: AudioQueue): void {
  const { ended, scheduled, items, flushed } = queue,
    pending = [...flushed, ...ended, ...scheduled.values(), ...items];
  discard(queue);
  queue.flushed = pending;
}

/** Web Audio sources cannot pause, so scheduled buffers return to the queue and replay on start. */
export function suspend(queue: AudioQueue): void {
  const pending = [...queue.scheduled.values()];
  stopNodes(queue);
  queue.items.unshift(...pending);
  queue.time = 0;
  queue.started = false;
}

export function startNode(queue: AudioQueue, item: QueueItem, context: AudioContext): void {
  const samples = item.samples();
  if (!item.frames) {
    // All of it was trimmed, or plays with the next buffer.
    queue.ended.push(item);
    return;
  }
  const { channels } = queue.f,
    buffer = context.createBuffer(channels, item.frames, queue.f.rate);
  for (let channel = 0; channel < channels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let index = 0; index < data.length; index++)
      data[index] = samples[index * channels + channel] ?? 0;
  }
  const source = context.createBufferSource();
  source.buffer = buffer;
  if (!queue.output || queue.output.context !== context) {
    queue.output = context.createGain();
    queue.output.connect(context.destination);
  }
  queue.output.gain.value = queue.volume;
  source.connect(queue.output);
  source.onended = () => {
    source.disconnect();
    queue.nodes.delete(source);
    queue.scheduled.delete(source);
    queue.ended.push(item);
  };
  queue.nodes.add(source);
  queue.scheduled.set(source, item);
  const when = Math.max(queue.time, context.currentTime + SCHEDULE_DELAY);
  source.start(when);
  queue.time = when + buffer.duration;
}
