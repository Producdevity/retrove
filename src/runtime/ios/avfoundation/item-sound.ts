import type { VideoSurface } from "./element";

/** How loud an item plays: what the player wants, what an audio mix leaves, and switched off tracks. */
export class ItemSound {
  /** What the audio mix leaves of the player's volume. */
  #gain = 1;
  #volume = 1;
  #muted = false;
  /** Whether the app has turned the sound tracks off. */
  #silent = false;
  constructor(private readonly surface: Pick<VideoSurface, "volume" | "muted">) {}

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
  get muted(): boolean {
    return this.surface.muted;
  }
  set muted(muted: boolean) {
    this.#muted = muted;
    this.surface.muted = muted || this.#silent;
  }
  /** Turns the sound off while no sound track plays, whatever the player wants. */
  setSilent(silent: boolean): void {
    this.#silent = silent;
    this.surface.muted = silent || this.#muted;
  }
}
