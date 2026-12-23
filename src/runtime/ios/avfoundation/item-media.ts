import { mutedUntilTap } from "../media/autoplay-gate";
import type { MoviePicture } from "../media/movie-picture";
import { ShownPicture } from "../media/shown-picture";
import { MediaReadyState } from "../media/movie-loading";
import { MoviePlayback } from "../media/movie-playback";
import { AvError, ItemStatus } from "./constants";
import { MediaFailure } from "./element";
import type { VideoNode } from "./element";

export type ItemChange =
  | "status"
  | "duration"
  | "presentationSize"
  | "loadedTimeRanges"
  | "playbackLikelyToKeepUp"
  | "playbackBufferEmpty"
  | "playbackBufferFull"
  | "playing"
  | "paused"
  | "seeked"
  | "ended"
  | "failedToEnd"
  | "stalled";
type Flag = "likelyToKeepUp" | "bufferEmpty" | "bufferFull";

type Listener = (change: ItemChange) => void;
/** MediaError codes. */
const MediaCode = { Decode: 3, NotSupported: 4 } as const;
const MIN_RATE = 0.0625;
const MAX_RATE = 16;
const MILLISECONDS = 1000;
/** How close to its end time playback has to be to stop there. */
const END_TOLERANCE = 0.002;
/** Events after which the distance to the end time is worked out again. */
const LIMIT_EVENTS = ["playing", "pause", "seeked", "timeupdate", "ratechange"] as const;
const REFRESH_EVENTS = [
  "loadedmetadata",
  "loadeddata",
  "canplay",
  "canplaythrough",
  "playing",
  "waiting",
  "stalled",
  "progress",
  "durationchange",
  "resize",
] as const;

export interface MediaOptions {
  readonly video: VideoNode;
  /** The browser address of the media, once it is known. */
  readonly source: Promise<string>;
  /** What the file says about its picture. */
  readonly picture: Promise<MoviePicture | undefined>;
  /** Whether a blocked play request waits for a tap. */
  readonly resume: (needed: boolean) => void;
  readonly diagnostic: (message: string, details?: unknown) => void;
}

/** One AVPlayerItem's media: the element, its readiness, buffering and seeking. */
export class ItemMedia {
  status: number = ItemStatus.Unknown;
  failure: MediaFailure | undefined;
  likelyToKeepUp = false;
  bufferEmpty = true;
  bufferFull = false;
  /** Whether an output takes the pictures, so that layers do not show them. */
  hidden = false;
  readonly #listeners = new Set<Listener>();
  readonly #playback: MoviePlayback;
  /** Counts the sources, of which only the last one opens. */
  #version = 0;
  /** What the audio mix leaves of the player's volume. */
  #gain = 1;
  #volume = 1;
  /** The object URL of a movie made for this item. */
  #made: string | undefined;
  #picture: ShownPicture;
  #opened = false;
  #closed = false;
  #wantsPlay = false;
  #start = 0;
  #seek: ((finished: boolean) => void) | undefined;
  #limit = Number.POSITIVE_INFINITY;
  #limited = false;
  #limitTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: MediaOptions) {
    const { video, diagnostic } = options;
    const { surface } = video;
    this.#picture = new ShownPicture(surface, undefined);
    this.#playback = new MoviePlayback(surface, video.document, {
      needsResume: mutedUntilTap({
        video: surface,
        document: video.document,
        alive: () => !this.#closed,
        replay: () => this.#playback.play(),
        report: options.resume,
        muted: () => diagnostic("Playing muted until the next tap"),
      }),
      failed: (error) => this.fail(new MediaFailure(AvError.DecodeFailed, String(error))),
    });
    for (const name of REFRESH_EVENTS) surface.addEventListener(name, this.#refresh);
    surface.addEventListener("loadeddata", this.#ready);
    surface.addEventListener("error", this.#errored);
    surface.addEventListener("ended", () => this.#emit("ended"));
    surface.addEventListener("seeked", this.#seeked);
    for (const name of LIMIT_EVENTS) surface.addEventListener(name, this.#checkLimit);
    surface.addEventListener("playing", () => this.#emit("playing"));
    surface.addEventListener("pause", () => this.#emit("paused"));
    surface.addEventListener("waiting", () => this.#emit("stalled"));
    this.#load(options.source);
  }

  get surface() {
    return this.options.video.surface;
  }
  get node(): HTMLElement | undefined {
    return this.options.video.node;
  }
  get closed(): boolean {
    return this.#closed;
  }
  /** Whether it plays a movie that was made for it. */
  get remade(): boolean {
    return this.#made !== undefined;
  }
  /**
   * Goes on with other media that has the same timing: a movie made for this item, which it
   * lets go of afterwards, or the asset's own again.
   */
  change(source: string, made: boolean): void {
    if (this.#opened) this.#start = this.surface.currentTime;
    this.#forget();
    if (made) this.#made = source;
    this.#load(Promise.resolve(source));
  }
  setVolume(volume: number): void {
    this.#volume = volume;
    this.surface.volume = volume * this.#gain;
  }
  /** Scales the player's volume; false where the page may not set the volume of media. */
  setGain(gain: number): boolean {
    this.#gain = gain;
    const wanted = this.#volume * gain;
    this.surface.volume = wanted;
    return this.surface.volume === wanted;
  }
  /** Shows the picture as `fit`, an object-fit. */
  show(fit: string): void {
    this.surface.style.objectFit = fit;
    this.#picture.update();
  }
  /** The size of the picture once the media has loaded. */
  get size() {
    return this.#picture.size;
  }
  get atEnd(): boolean {
    return this.surface.ended || this.#limited;
  }
  get seconds(): number {
    return this.surface.currentTime;
  }
  get duration(): number {
    return this.surface.duration;
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Ranges of the media the browser holds, in seconds. */
  loadedRanges(): { start: number; duration: number }[] {
    const { buffered } = this.surface;
    return Array.from({ length: buffered.length }, (_, index) => ({
      start: buffered.start(index),
      duration: buffered.end(index) - buffered.start(index),
    }));
  }

  play(rate: number): void {
    this.surface.playbackRate = Math.min(MAX_RATE, Math.max(MIN_RATE, rate));
    this.#wantsPlay = true;
    if (this.#opened) this.#playback.play();
  }

  pause(): void {
    this.#wantsPlay = false;
    if (this.#opened) this.#playback.pause();
  }

  /** Resolves true when the seek completed and false when another seek or a failure ended it. */
  seek(seconds: number): Promise<boolean> {
    this.cancelSeeks();
    if (this.status === ItemStatus.Failed || Number.isNaN(seconds)) return Promise.resolve(false);
    return new Promise((resolve) => {
      this.#seek = resolve;
      const target = this.#clamp(seconds);
      if (target < this.#limit) this.#limited = false;
      if (this.#opened) this.surface.currentTime = target;
      else this.#start = target;
    });
  }

  /** Stops forward playback at `seconds`; NaN or infinity removes the limit. */
  setEndLimit(seconds: number): void {
    this.#limit = Number.isNaN(seconds) ? Number.POSITIVE_INFINITY : seconds;
    this.#limited = false;
    this.#checkLimit();
  }

  cancelSeeks(): void {
    const pending = this.#seek;
    this.#seek = undefined;
    pending?.(false);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.cancelSeeks();
    clearTimeout(this.#limitTimer);
    this.#playback.close();
    this.#listeners.clear();
    this.options.resume(false);
    this.options.video.dispose();
    this.#forget();
  }

  fail(failure: MediaFailure): void {
    if (this.#closed || this.status === ItemStatus.Failed) return;
    const playing = this.status === ItemStatus.ReadyToPlay;
    this.failure = failure;
    this.status = ItemStatus.Failed;
    this.cancelSeeks();
    this.options.diagnostic("Media failed", { code: failure.code, message: failure.message });
    this.#emit("status");
    if (playing) this.#emit("failedToEnd");
  }

  #forget(): void {
    if (this.#made) URL.revokeObjectURL(this.#made);
    this.#made = undefined;
  }
  #load(source: Promise<string>): void {
    const version = ++this.#version;
    Promise.all([source, this.options.picture]).then(
      (loaded) => {
        if (version === this.#version) this.#open(loaded);
      },
      (error: unknown) => {
        if (version !== this.#version) return;
        this.fail(
          error instanceof MediaFailure ? error : new MediaFailure(AvError.Unknown, String(error)),
        );
      },
    );
  }
  #clamp(seconds: number): number {
    const { duration } = this.surface;
    const limit = Number.isFinite(duration) ? duration : Number.MAX_SAFE_INTEGER;
    return Math.min(limit, Math.max(0, Number.isFinite(seconds) ? seconds : limit));
  }

  #emit(change: ItemChange): void {
    for (const listener of [...this.#listeners]) listener(change);
  }

  readonly #checkLimit = (): void => {
    clearTimeout(this.#limitTimer);
    const { surface } = this;
    if (this.#closed || !Number.isFinite(this.#limit) || surface.paused || this.#limited) return;
    const remaining = this.#limit - surface.currentTime;
    if (remaining > END_TOLERANCE) {
      const wait = (remaining / Math.max(surface.playbackRate, MIN_RATE)) * MILLISECONDS;
      this.#limitTimer = setTimeout(this.#checkLimit, wait);
      return;
    }
    this.#limited = true;
    this.#playback.pause();
    this.#emit("ended");
  };

  readonly #open = ([href, picture]: readonly [string, MoviePicture | undefined]): void => {
    if (this.#closed) return;
    this.#opened = true;
    this.#picture = new ShownPicture(this.surface, picture);
    this.surface.src = href;
    if (this.#start > 0) this.surface.currentTime = this.#start;
    if (this.#wantsPlay) this.#playback.play();
  };

  readonly #ready = (): void => {
    if (this.status !== ItemStatus.Unknown) return;
    this.status = ItemStatus.ReadyToPlay;
    this.#emit("status");
  };

  readonly #errored = (): void => {
    const code = this.surface.error?.code;
    if (code === MediaCode.NotSupported)
      this.fail(new MediaFailure(AvError.FileFormatNotRecognized, "Media format is not supported"));
    else
      this.fail(
        new MediaFailure(
          code === MediaCode.Decode ? AvError.DecodeFailed : AvError.Unknown,
          "Media failed to decode",
        ),
      );
  };

  readonly #seeked = (): void => {
    const pending = this.#seek;
    this.#seek = undefined;
    pending?.(true);
    this.#emit("seeked");
  };

  readonly #refresh = (event: Event): void => {
    const { readyState, duration, buffered } = this.surface;
    this.#flag(
      "likelyToKeepUp",
      readyState >= MediaReadyState.FutureData,
      "playbackLikelyToKeepUp",
    );
    this.#flag("bufferEmpty", readyState < MediaReadyState.CurrentData, "playbackBufferEmpty");
    this.#flag(
      "bufferFull",
      readyState >= MediaReadyState.EnoughData &&
        buffered.length > 0 &&
        buffered.end(buffered.length - 1) >= duration,
      "playbackBufferFull",
    );
    if (event.type === "progress") this.#emit("loadedTimeRanges");
    if (event.type === "durationchange" || event.type === "loadedmetadata") this.#emit("duration");
    if (event.type === "resize" || event.type === "loadedmetadata") this.#emit("presentationSize");
  };

  #flag(field: Flag, value: boolean, change: ItemChange): void {
    if (this[field] === value) return;
    this[field] = value;
    this.#emit(change);
  }
}
