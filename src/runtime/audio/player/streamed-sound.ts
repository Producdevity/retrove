import type { SampleReader } from "../files/sample-reader";

/** Seconds of sound decoded at a time. */
const PART_SECONDS = 2;
/** Frames after a part that interpolation at its end looks at. */
const GUARD_FRAMES = 8;
/** Decoded parts to keep, for the level meters and for voices that start again where one was. */
const KEPT_PARTS = 6;

/** The sound from frame `start` on. The buffer goes on for a few frames after `frames`. */
export interface SoundPart {
  readonly start: number;
  readonly frames: number;
  readonly buffer: AudioBuffer;
}

/** A sound too long to hold decoded. It has the same dimensions as the AudioBuffer it stands for. */
export class StreamedSound {
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  /** The start, which stays decoded so that playing and looping begin at once. */
  #opening: SoundPart | undefined;
  /** Other parts by where they start, the one used last at the end. */
  readonly #parts = new Map<number, SoundPart>();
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
  get #partFrames(): number {
    return Math.round(PART_SECONDS * this.sampleRate);
  }
  #partStart(frame: number): number {
    return frame - (frame % this.#partFrames);
  }
  /** The part that holds `frame`, if it is decoded. */
  ready(frame: number): SoundPart | undefined {
    const start = this.#partStart(frame),
      part = this.#parts.get(start);
    if (!start) return this.#opening;
    if (part) this.#keep(part);
    return part;
  }
  /**
   * The part that holds `frame`. Reads follow each other, because the decoder has one place; one
   * that is no longer `wanted` when its turn comes is left out.
   */
  async part(frame: number, wanted: () => boolean): Promise<SoundPart | undefined> {
    const task = this.#last.then(async () => {
      const ready = this.ready(frame);
      if (ready || !wanted()) return ready;
      const part = await this.#decode(this.#partStart(frame));
      this.#keep(part);
      return part;
    });
    this.#last = task.catch(() => undefined);
    return task;
  }
  #keep(part: SoundPart): void {
    this.#parts.delete(part.start);
    this.#parts.set(part.start, part);
    const [oldest] = this.#parts.keys();
    if (this.#parts.size > KEPT_PARTS && oldest !== undefined) this.#parts.delete(oldest);
  }
  async #decode(start: number): Promise<SoundPart> {
    const { numberOfChannels: channels, sampleRate } = this,
      frames = Math.min(this.#partFrames, this.length - start),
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
    const start = this.#partStart(to - 1),
      part = start ? this.#parts.get(start) : this.#opening;
    if (!part) return new Float32Array();
    return part.buffer.getChannelData(channel).subarray(Math.max(0, from - start), to - start);
  }
  close(): void {
    this.reader.close();
    this.#parts.clear();
  }
}

export type PlayerSound = AudioBuffer | StreamedSound;
