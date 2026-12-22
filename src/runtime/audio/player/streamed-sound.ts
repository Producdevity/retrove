import type { SampleReader } from "../files/sample-reader";

/** Seconds of sound decoded at a time. */
export const CHUNK_SECONDS = 2;
/** Frames after a chunk that interpolation at its end looks at. */
const GUARD_FRAMES = 8;
/** Chunks kept for the level meters: those that play, wait, or have just played. */
const KEPT_CHUNKS = 6;

interface Chunk {
  readonly start: number;
  readonly frames: number;
  readonly buffer: AudioBuffer;
}

/** A sound too long to hold decoded. It has the same dimensions as the AudioBuffer it stands for. */
export class StreamedSound {
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  #chunks: Chunk[] = [];
  /** The start, which stays decoded so that playing and looping begin at once. */
  #opening: Chunk | undefined;
  #last: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly reader: SampleReader,
    private readonly context: BaseAudioContext,
  ) {
    this.length = reader.frames;
    this.sampleRate = reader.format.rate;
    this.numberOfChannels = reader.format.channels;
  }
  static async open(reader: SampleReader, context: BaseAudioContext): Promise<StreamedSound> {
    const sound = new StreamedSound(reader, context);
    sound.#opening = await sound.#decode(0);
    return sound;
  }

  get duration(): number {
    return this.length / this.sampleRate;
  }
  get #chunkFrames(): number {
    return Math.round(CHUNK_SECONDS * this.sampleRate);
  }
  /** Frames from `start` to where the next chunk begins. */
  chunkFrames(start: number): number {
    return Math.min(this.#chunkFrames, this.length - start);
  }
  /** The chunk at `start`, if it can play without waiting for the decoder. */
  ready(start: number): AudioBuffer | undefined {
    return start === 0 ? this.#opening?.buffer : undefined;
  }
  /** Decodes the chunk at `start`. Reads follow each other, because the decoder has one place. */
  async chunk(start: number): Promise<AudioBuffer> {
    const task = this.#last.then(() => this.#decode(start));
    this.#last = task.catch(() => undefined);
    const chunk = await task;
    this.#chunks = [...this.#chunks, chunk].slice(-KEPT_CHUNKS);
    return chunk.buffer;
  }
  async #decode(start: number): Promise<Chunk> {
    const { numberOfChannels: channels, sampleRate } = this,
      frames = this.chunkFrames(start),
      buffer = this.context.createBuffer(channels, frames + GUARD_FRAMES, sampleRate),
      following = Math.min(GUARD_FRAMES, this.length - start - frames),
      samples = await this.reader.read(start, frames + following);
    for (let channel = 0; channel < channels; channel++) {
      const target = buffer.getChannelData(channel);
      for (let frame = 0; frame < frames + following; frame++)
        target[frame] = samples[frame * channels + channel] ?? 0;
      // A loop goes on with the start.
      const opening = this.#opening?.buffer.getChannelData(channel);
      if (opening) target.set(opening.subarray(0, GUARD_FRAMES - following), frames + following);
    }
    return { start, frames, buffer };
  }

  /** The samples of a channel between two frames, as far as they are still decoded. */
  samples(channel: number, from: number, to: number): Float32Array {
    const chunk = [this.#opening, ...this.#chunks].find(
      (each) => each && to > each.start && to <= each.start + each.frames,
    );
    if (!chunk) return new Float32Array();
    return chunk.buffer
      .getChannelData(channel)
      .subarray(Math.max(0, from - chunk.start), to - chunk.start);
  }
  close(): void {
    this.reader.close();
    this.#chunks = [];
  }
}

export type PlayerSound = AudioBuffer | StreamedSound;
