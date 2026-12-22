import type { SoundPart, StreamedSound } from "./streamed-sound";

/** Parts that play or wait to, enough for a page that is busy or in the background. */
const PARTS_AHEAD = 4;
/** How far ahead of the audio clock a part is scheduled at the latest. */
const SCHEDULE_SECONDS = 0.01;
/** With this much to play the page gets a turn before the next part is decoded. */
const ENOUGH_SECONDS = 0.5;

const pageTurn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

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
    const first = sound.ready(this.#frame);
    if (first) {
      // A start as late as that is not heard, but a missing attack is.
      this.#time = Math.max(place.when, this.#earliest);
      this.#schedule(first);
    }
    // Not at once, because the caller has yet to learn about this voice.
    void Promise.resolve().then(() => this.fill());
  }

  /** The first time that a source can still be scheduled for. A clock that stands at 0 has yet to run. */
  get #earliest(): number {
    const { currentTime } = this.context;
    return currentTime ? currentTime + SCHEDULE_SECONDS : 0;
  }
  get #wanting(): boolean {
    return !this.#stopped && this.#left > 0 && this.#sources.size < PARTS_AHEAD;
  }
  /** Decodes and schedules parts until enough wait. */
  async fill(): Promise<void> {
    if (this.#filling) return;
    this.#filling = true;
    try {
      while (this.#wanting) {
        this.#skipMissed();
        const part =
          this.sound.ready(this.#frame) ??
          (await this.sound.part(this.#frame, () => !this.#stopped));
        if (part && !this.#stopped && this.#left > 0) this.#schedule(part);
        if (this.#wanting && this.#time > this.context.currentTime + ENOUGH_SECONDS)
          await pageTurn();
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

  /** Moves past what should have played already, after the page stood still for long. */
  #skipMissed(): void {
    const { sound, place } = this,
      speed = sound.sampleRate * place.rate,
      missed = Math.floor((this.#earliest - this.#time) * speed);
    if (missed > 0) this.#advance(Math.min(missed, this.#left));
  }
  #advance(frames: number): void {
    this.#frame = (this.#frame + frames) % this.sound.length;
    this.#left -= frames;
    this.#time += frames / this.sound.sampleRate / this.place.rate;
  }
  /**
   * Schedules the rest of a part. It ends at the very time the next one starts, which browsers
   * place between two frames of the output; an offset between two frames they would round.
   */
  #schedule({ start: partStart, frames, buffer }: SoundPart): void {
    const { context, sound, place } = this,
      within = this.#frame - partStart,
      begin = this.#time;
    this.#advance(Math.min(frames - within, this.#left));
    const start = Math.max(begin, this.#earliest),
      stop = this.#time;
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
    source.start(start, within / sound.sampleRate + (start - begin) * place.rate);
    source.stop(stop);
    this.#sources.add(source);
  }
  #finish(): void {
    if (this.#stopped || this.#filling || this.#left > 0 || this.#sources.size) return;
    this.#stopped = true;
    this.ended();
  }
}
