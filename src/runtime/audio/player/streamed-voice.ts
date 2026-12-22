import type { StreamedSound } from "./streamed-sound";

/** Chunks that wait to play, enough for a page that is busy or in the background. */
const CHUNKS_AHEAD = 4;
/** How far ahead of the audio clock a chunk is scheduled at the latest. */
const SCHEDULE_SECONDS = 0.01;

export interface StreamPlace {
  /** Clock time at which the sound is at `offset` seconds. */
  readonly when: number;
  readonly offset: number;
  /** Seconds of sound to play, at its own speed; more than are left play it from the start again. */
  readonly seconds: number;
  readonly rate: number;
}

/** One playback of a streamed sound: a chain of short sources, refilled as they end. */
export class StreamedVoice {
  readonly #sources = new Set<AudioBufferSourceNode>();
  /** The next frame of the sound, how many are left, and the exact clock time they start at. */
  #frame: number;
  #left: number;
  #time: number;
  #filling = false;
  #stopped = false;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly destination: AudioNode,
    private readonly sound: StreamedSound,
    private readonly place: StreamPlace,
    private readonly ended: () => void,
  ) {
    const { sampleRate, length } = sound;
    this.#frame = Math.min(length, Math.round(place.offset * sampleRate)) % length;
    this.#left = Math.round(place.seconds * sampleRate);
    this.#time = place.when;
    const opening = sound.ready(this.#frame);
    if (opening) {
      // A start as late as that is not heard, but a missing attack is.
      this.#time = Math.max(place.when, this.#earliest);
      this.#schedule(opening);
    }
    // Not at once, because the caller has yet to learn about this voice.
    void Promise.resolve().then(() => this.fill());
  }

  /** The first time that a source can still be scheduled for. A clock that stands at 0 has yet to run. */
  get #earliest(): number {
    const { currentTime } = this.context;
    return currentTime ? currentTime + SCHEDULE_SECONDS : 0;
  }
  /** Decodes and schedules chunks until enough wait. */
  async fill(): Promise<void> {
    if (this.#filling) return;
    this.#filling = true;
    try {
      while (!this.#stopped && this.#left > 0 && this.#sources.size < CHUNKS_AHEAD) {
        const buffer = this.sound.ready(this.#frame) ?? (await this.sound.chunk(this.#frame));
        if (!this.#stopped) this.#schedule(buffer);
      }
    } catch {
      // Nothing more can be read, so what is scheduled ends the sound.
      this.#left = 0;
    } finally {
      this.#filling = false;
    }
    this.#finish();
  }
  stop(): void {
    this.#stopped = true;
    for (const source of this.#sources) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    this.#sources.clear();
  }

  /**
   * Schedules the next chunk. Sources start and stop on whole frames of the output, each at the
   * offset that this time has in it, so that chunks join without a gap whatever the rates are.
   */
  #schedule(buffer: AudioBuffer): void {
    const { context, sound, place } = this,
      frames = Math.min(sound.chunkFrames(this.#frame), this.#left),
      begin = this.#time,
      end = begin + frames / sound.sampleRate / place.rate;
    this.#frame = (this.#frame + frames) % sound.length;
    this.#left -= frames;
    this.#time = end;
    const grid = (time: number) => Math.ceil(time * context.sampleRate) / context.sampleRate,
      start = grid(Math.max(begin, this.#earliest)),
      stop = grid(end);
    if (start >= stop) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = place.rate;
    source.connect(this.destination);
    source.onended = () => {
      source.disconnect();
      this.#sources.delete(source);
      if (this.#left > 0) void this.fill();
      else this.#finish();
    };
    this.#sources.add(source);
    source.start(start, (start - begin) * place.rate);
    source.stop(stop);
  }
  #finish(): void {
    if (this.#stopped || this.#filling || this.#left > 0 || this.#sources.size) return;
    this.#stopped = true;
    this.ended();
  }
}
