const BEAT_MS = 100;
/** How long a codec may keep silent while the app or an export waits for it. */
export const CODEC_SILENCE_MS = 3000;

/**
 * Ends a wait for a codec that may never answer. It counts beats and not the clock, so that a page
 * that stood still does not take its own pause for silence.
 */
export class Patience {
  #left = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  constructor(
    private readonly limit: number,
    private readonly ended: () => void,
  ) {}
  /** Starts the wait, or starts it anew after a sign of life. */
  start(): void {
    this.#left = Math.ceil(this.limit / BEAT_MS);
    this.#timer ??= setTimeout(this.#beat, BEAT_MS);
  }
  stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
  readonly #beat = (): void => {
    this.#timer = undefined;
    if (--this.#left > 0) this.#timer = setTimeout(this.#beat, BEAT_MS);
    else this.ended();
  };
}
