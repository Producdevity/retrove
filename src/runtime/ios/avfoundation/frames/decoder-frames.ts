import { AvError } from "../constants";
import { MediaFailure } from "../element";
import type { Movie, MovieTrack } from "../container/movie";
import { CODEC_SILENCE_MS, Patience } from "../patience";
import { decoderConfig } from "./codec";
import { FrameOrder } from "./frame-order";
import type { Frame, FrameCursor, FrameSource, Picture } from "./picture";

const MICROSECONDS = 1_000_000;
/** Samples given to the decoder ahead of its output. */
const MAX_QUEUED = 4;
/** Pictures decoded ahead of the caller; decoders have few to give. */
const PICTURES_AHEAD = 3;
/** Pictures that can overtake one another; one still missing after so many was dropped. */
const MAX_REORDERED = 16;
/** Not every browser says when the decoder has room again. */
const ROOM_CHECK_MS = 10;

const pictureOf = (frame: VideoFrame): Picture => ({
  source: frame,
  frame,
  width: frame.displayWidth,
  height: frame.displayHeight,
  ...(frame.visibleRect ? { stored: frame.visibleRect } : {}),
  close: () => frame.close(),
});

/** Decodes the samples of a track from one position on, a few pictures ahead of the caller. */
class DecoderCursor implements FrameCursor {
  readonly #decoder: VideoDecoder;
  readonly #ready = new Map<number, VideoFrame>();
  /** Sample numbers by the time stamp that the decoder hands back. */
  readonly #stamps = new Map<number, number>();
  #position: number;
  #fed: number;
  #feeding = false;
  #flushing = false;
  #flushed = false;
  #closed = false;
  #failure: MediaFailure | undefined;
  #wake: (() => void) | undefined;
  #roomCheck: ReturnType<typeof setTimeout> | undefined;
  readonly #first: number;
  /** Runs while a caller waits for a picture. */
  readonly #patience = new Patience(CODEC_SILENCE_MS, () =>
    this.#fail("The decoder does not answer"),
  );

  constructor(
    private readonly movie: Movie,
    private readonly track: MovieTrack,
    private readonly order: FrameOrder,
    config: VideoDecoderConfig,
    ticks: number,
  ) {
    this.#position = order.at(ticks);
    this.#first = order.key(order.sample(this.#position) ?? 0);
    this.#fed = this.#first;
    this.#decoder = new VideoDecoder({
      output: (frame) => this.#output(frame),
      error: (error) => this.#fail(error),
    });
    this.#decoder.addEventListener("dequeue", () => this.#progress());
    try {
      this.#decoder.configure(config);
    } catch (error) {
      this.#fail(error);
    }
  }

  async next(): Promise<Frame | undefined> {
    if (!this.#ready.has(this.#position)) this.#patience.start();
    try {
      return await this.#next();
    } finally {
      this.#patience.stop();
    }
  }
  async #next(): Promise<Frame | undefined> {
    for (;;) {
      if (this.#failure) throw this.#failure;
      const position = this.#position;
      if (this.#closed || position >= this.order.count) return undefined;
      const frame = this.#ready.get(position);
      if (frame) {
        this.#ready.delete(position);
        this.#position++;
        void this.#feed();
        return {
          ticks: this.order.ticks(position),
          duration: this.order.duration(position),
          picture: pictureOf(frame),
        };
      }
      if (this.#dropped(position)) this.#position++;
      else {
        const woken = new Promise<void>((resolve) => (this.#wake = resolve));
        void this.#feed();
        await woken;
      }
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#roomCheck);
    for (const frame of this.#ready.values()) frame.close();
    this.#ready.clear();
    if (this.#decoder.state !== "closed") this.#decoder.close();
    this.#progress();
  }

  #dropped(position: number): boolean {
    if (this.#flushed) return true;
    for (const ready of this.#ready.keys()) if (ready > position + MAX_REORDERED) return true;
    return false;
  }
  #progress(): void {
    const wake = this.#wake;
    this.#wake = undefined;
    wake?.();
    void this.#feed();
  }
  #output(frame: VideoFrame): void {
    const sample = this.#stamps.get(frame.timestamp),
      position = sample === undefined ? -1 : this.order.position(sample);
    this.#stamps.delete(frame.timestamp);
    if (this.#closed || position < this.#position) frame.close();
    else {
      this.#ready.get(position)?.close();
      this.#ready.set(position, frame);
    }
    if (this.#wake) this.#patience.start();
    this.#progress();
  }
  #fail(error: unknown): void {
    this.#failure ??= new MediaFailure(AvError.DecodeFailed, String(error));
    this.#progress();
  }
  /** Whether the decoder should get another sample now. */
  #hungry(): boolean {
    if (this.#closed || this.#failure || this.#fed >= this.track.samples.count) return false;
    const wanted = !this.#ready.has(this.#position) || this.#ready.size < PICTURES_AHEAD,
      room = this.#decoder.decodeQueueSize < MAX_QUEUED;
    clearTimeout(this.#roomCheck);
    if (wanted && !room) this.#roomCheck = setTimeout(() => this.#progress(), ROOM_CHECK_MS);
    return wanted && room;
  }
  async #feed(): Promise<void> {
    if (this.#feeding) return;
    this.#feeding = true;
    try {
      while (this.#hungry()) await this.#decode(this.#fed++);
      if (this.#fed >= this.track.samples.count && !this.#flushing && !this.#closed) {
        this.#flushing = true;
        await this.#decoder.flush();
        this.#flushed = true;
        this.#progress();
      }
    } catch (error) {
      if (!this.#closed) this.#fail(error);
    } finally {
      this.#feeding = false;
    }
  }
  async #decode(sample: number): Promise<void> {
    const { samples, timescale } = this.track,
      key = sample === this.#first || this.order.isKey(sample),
      stamp = Math.round(((samples.presentation[sample] ?? 0) * MICROSECONDS) / timescale);
    const data = await this.movie.read(samples.at[sample] ?? 0, samples.bytes[sample] ?? 0);
    if (this.#closed || this.#failure) return;
    this.#stamps.set(stamp, sample);
    this.#decoder.decode(
      new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp: stamp, data: data.slice() }),
    );
  }
}

/** Pictures decoded by WebCodecs, or undefined where the browser cannot decode the track with it. */
export async function decoderFrames(
  movie: Movie,
  track: MovieTrack,
): Promise<FrameSource | undefined> {
  if (typeof VideoDecoder === "undefined") return undefined;
  const config = decoderConfig(track);
  if (!config || !track.samples.count) return undefined;
  const support = await VideoDecoder.isConfigSupported(config).catch(() => undefined);
  if (!support?.supported) return undefined;
  const order = new FrameOrder(track.samples);
  return {
    open: (ticks) => new DecoderCursor(movie, track, order, config, ticks),
    close: () => undefined,
  };
}
