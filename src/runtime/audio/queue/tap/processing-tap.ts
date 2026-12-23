import { read32, write32 } from "../../../memory/guest-memory";
import type { AudioRuntime } from "../../units/audio-state";
import { BufferList } from "../../files/client-format";
import { writeTimeStamp } from "../../toolbox/time-stamp";
import type { AudioQueue, QueueItem } from "../audio-queue-state";

const SAMPLE_BYTES = 4;
const STAMP_BYTES = 64;
/** Room for the flags and the frame count after the time stamp. */
const WORDS_BYTES = 8;
const WORD_BYTES = 4;
/** The most frames one callback is asked for. */
export const TAP_FRAMES = 4096;
export const TapFlag = {
  PreEffects: 1,
  PostEffects: 2,
  Siphon: 4,
  Start: 0x100,
  End: 0x200,
} as const;

/** The part of an item that the callback is working on. */
interface Slice {
  readonly samples: Float32Array;
  readonly start: number;
  readonly frames: number;
  readonly flags: number;
  taken: number;
}

/** One AudioQueueProcessingTap: planar 32-bit floats of each buffer pass through the guest's callback. */
export class ProcessingTap {
  readonly #memory: number;
  readonly #listBytes: number;
  readonly #done = new WeakSet<QueueItem>();
  #slice: Slice | undefined;
  #frames = 0;
  #closed = false;

  constructor(
    private readonly runtime: AudioRuntime,
    readonly queue: AudioQueue,
    private readonly handle: number,
    private readonly callback: { proc: number; client: number; flags: number },
  ) {
    const { channels } = queue.f;
    this.#listBytes = BufferList.First + channels * BufferList.Stride;
    this.#memory = runtime.heap.alloc(
      this.#listBytes + STAMP_BYTES + WORDS_BYTES + channels * TAP_FRAMES * SAMPLE_BYTES,
    );
  }
  get ready(): boolean {
    return this.#memory !== 0;
  }
  /** The queue's sample time and frame count of the running callback. */
  get time(): { sample: number; frames: number } | undefined {
    return this.#slice && { sample: this.#frames, frames: this.#slice.frames };
  }
  close(): void {
    this.queue.process = undefined;
    this.#closed = true;
    // A callback that still runs, maybe on another thread, uses the memory until it ends.
    if (!this.#slice) this.runtime.heap.free(this.#memory);
  }

  async process(item: QueueItem): Promise<void> {
    if (this.#done.has(item)) return;
    this.#done.add(item);
    const samples = item.samples(),
      { queue } = this;
    for (let start = 0; start < item.frames; start += TAP_FRAMES) {
      const frames = Math.min(TAP_FRAMES, item.frames - start),
        ends = queue.stopping && start + frames === item.frames && queue.items.at(-1) === item,
        flags = (this.#frames ? 0 : TapFlag.Start) | (ends ? TapFlag.End : 0);
      await this.#run({ samples, start, frames, flags, taken: 0 });
      this.#frames += frames;
      // The app may have closed the tap or stopped the queue.
      if (this.#closed || !queue.items.includes(item)) return;
    }
  }

  /** AudioQueueProcessingTapGetSourceAudio: the queue's own samples, into the caller's buffers. */
  source(frames: number, list: number): { frames: number; flags: number } | undefined {
    const slice = this.#slice,
      { cpu } = this.runtime,
      { channels } = this.queue.f;
    if (!slice || this.callback.flags & TapFlag.Siphon) return undefined;
    const count = Math.min(frames, slice.frames - slice.taken);
    for (let channel = 0; channel < Math.min(channels, read32(cpu, list)); channel++) {
      const entry = list + BufferList.First + channel * BufferList.Stride,
        given = read32(cpu, entry + BufferList.Data) || this.#channelMemory(channel);
      write32(cpu, entry + BufferList.Data, given);
      write32(cpu, entry + BufferList.ByteSize, frames * SAMPLE_BYTES);
      const values = new Float32Array(frames);
      for (let frame = 0; frame < count; frame++)
        values[frame] =
          slice.samples[(slice.start + slice.taken + frame) * channels + channel] ?? 0;
      cpu.write(given, new Uint8Array(values.buffer));
    }
    slice.taken += count;
    return { frames: count, flags: slice.flags };
  }

  #channelMemory(channel: number): number {
    return (
      this.#memory +
      this.#listBytes +
      STAMP_BYTES +
      WORDS_BYTES +
      channel * TAP_FRAMES * SAMPLE_BYTES
    );
  }
  async #run(slice: Slice): Promise<void> {
    const { cpu, callGuest } = this.runtime,
      { channels } = this.queue.f,
      siphon = !!(this.callback.flags & TapFlag.Siphon),
      list = this.#memory,
      stamp = list + this.#listBytes,
      flags = stamp + STAMP_BYTES,
      produced = flags + WORD_BYTES;
    write32(cpu, list, channels);
    for (let channel = 0; channel < channels; channel++) {
      const entry = list + BufferList.First + channel * BufferList.Stride,
        values = new Float32Array(slice.frames);
      if (siphon)
        for (let frame = 0; frame < slice.frames; frame++)
          values[frame] = slice.samples[(slice.start + frame) * channels + channel] ?? 0;
      write32(cpu, entry, 1);
      write32(cpu, entry + BufferList.ByteSize, slice.frames * SAMPLE_BYTES);
      write32(cpu, entry + BufferList.Data, this.#channelMemory(channel));
      cpu.write(this.#channelMemory(channel), new Uint8Array(values.buffer));
    }
    writeTimeStamp(cpu, stamp, { sample: this.#frames });
    write32(cpu, flags, slice.flags);
    write32(cpu, produced, slice.frames);
    this.#slice = slice;
    try {
      const { proc, client } = this.callback;
      await callGuest(proc, [client, this.handle, slice.frames, stamp, flags, produced, list]);
    } finally {
      this.#slice = undefined;
      if (this.#closed) this.runtime.heap.free(this.#memory);
    }
    if (!siphon && !this.#closed)
      this.#store(slice, list, Math.min(slice.frames, read32(cpu, produced)));
  }
  #store({ samples, start, frames }: Slice, list: number, produced: number): void {
    const { cpu } = this.runtime,
      { channels } = this.queue.f;
    for (let channel = 0; channel < channels; channel++) {
      const data = read32(
          cpu,
          list + BufferList.First + channel * BufferList.Stride + BufferList.Data,
        ),
        bytes = data ? cpu.read(data, produced * SAMPLE_BYTES).slice() : new Uint8Array(),
        values = new Float32Array(bytes.buffer);
      for (let frame = 0; frame < frames; frame++)
        samples[(start + frame) * channels + channel] = values[frame] ?? 0;
    }
  }
}
