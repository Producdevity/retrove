import type { VideoNode, VideoSurface } from "./element";

const READY_ENOUGH = 4;
/** Lets the double stand where the page would hand over a real element. */
const asElement = (_value: object): _value is HTMLElement => true;

/** A media element that loads on the next turn and plays only as far as the test advances it. */
export class FakeVideo extends EventTarget implements VideoSurface {
  #source = "";
  duration = Number.NaN;
  readyState = 0;
  videoWidth = 0;
  videoHeight = 0;
  paused = true;
  ended = false;
  error: { readonly code: number } | null = null;
  volume = 1;
  muted = false;
  playbackRate = 1;
  playRejection: DOMException | undefined;
  readonly style = { objectFit: "", display: "" };
  readonly hidden = false;
  disposed = false;
  buffered = { length: 0, start: () => 0, end: () => 0 };
  readonly mediaSize: { width: number; height: number; seconds: number };
  #time = 0;

  constructor(size = { width: 640, height: 360, seconds: 10 }) {
    super();
    this.mediaSize = size;
  }

  get src(): string {
    return this.#source;
  }
  set src(value: string) {
    this.#source = value;
    if (value) this.#load();
  }

  get currentTime(): number {
    return this.#time;
  }
  set currentTime(value: number) {
    this.#time = value;
    this.ended = false;
    setImmediate(() => this.dispatchEvent(new Event("seeked")));
  }

  #load(): void {
    queueMicrotask(() => {
      this.duration = this.mediaSize.seconds;
      this.videoWidth = this.mediaSize.width;
      this.videoHeight = this.mediaSize.height;
      this.readyState = READY_ENOUGH;
      this.buffered = { length: 1, start: () => 0, end: () => this.duration };
      for (const name of ["loadedmetadata", "loadeddata", "canplay"])
        this.dispatchEvent(new Event(name));
    });
  }

  fail(code: number): void {
    this.error = { code };
    this.dispatchEvent(new Event("error"));
  }

  async play(): Promise<void> {
    if (this.playRejection) throw this.playRejection;
    this.paused = false;
    this.dispatchEvent(new Event("play"));
    this.dispatchEvent(new Event("playing"));
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }

  /** Plays to the end of the media, as the element does when nothing stops it. */
  finish(): void {
    this.#time = this.duration;
    this.paused = true;
    this.ended = true;
    this.dispatchEvent(new Event("pause"));
    this.dispatchEvent(new Event("ended"));
  }

  advance(seconds: number): void {
    this.#time += seconds;
  }

  node(): VideoNode {
    return {
      surface: this,
      node: asElement(this) ? this : undefined,
      document: this,
      dispose: () => {
        this.disposed = true;
      },
    };
  }
}
