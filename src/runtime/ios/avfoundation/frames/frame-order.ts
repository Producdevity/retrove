import type { MovieSamples } from "../container/movie-samples";

/** The samples of a video track in the order they are shown. */
export class FrameOrder {
  /** Sample numbers by position. */
  readonly #shown: Uint32Array;
  /** Positions by sample number. */
  readonly #position: Uint32Array;
  readonly #keys: ReadonlySet<number> | undefined;
  constructor(readonly samples: MovieSamples) {
    const { count, presentation, keys } = samples;
    this.#keys = keys && new Set(keys);
    this.#shown = Uint32Array.from({ length: count }, (_, index) => index).sort(
      (left, right) => (presentation[left] ?? 0) - (presentation[right] ?? 0) || left - right,
    );
    this.#position = new Uint32Array(count);
    this.#shown.forEach((sample, position) => (this.#position[sample] = position));
  }
  get count(): number {
    return this.samples.count;
  }
  sample(position: number): number | undefined {
    return this.#shown[position];
  }
  position(sample: number): number {
    return this.#position[sample] ?? 0;
  }
  ticks(position: number): number {
    return this.samples.presentation[this.#shown[position] ?? 0] ?? 0;
  }
  /** How long the picture at a position is shown. */
  duration(position: number): number {
    if (position + 1 < this.count) return this.ticks(position + 1) - this.ticks(position);
    return this.samples.duration[this.#shown[position] ?? 0] ?? 0;
  }
  /** The position of the picture that is shown at `ticks`, which is the first one before it starts. */
  at(ticks: number): number {
    let low = 0,
      high = this.count;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.ticks(middle) <= ticks) low = middle + 1;
      else high = middle;
    }
    return Math.max(0, low - 1);
  }
  /** The positions of the last key frame up to a position and of the next one. */
  keysAround(position: number): number[] {
    const { keys } = this.samples,
      sample = this.sample(position) ?? 0;
    if (!keys) return position + 1 < this.count ? [position, position + 1] : [position];
    const next = keys.find((key) => key > sample),
      before = this.position(this.key(sample));
    return next === undefined ? [before] : [before, this.position(next)];
  }
  isKey(sample: number): boolean {
    return this.#keys?.has(sample) ?? true;
  }
  /** The sample to start decoding with so that `sample` comes out whole. */
  key(sample: number): number {
    const { keys } = this.samples;
    if (!keys) return sample;
    let found = 0;
    for (const key of keys) {
      if (key > sample) break;
      found = key;
    }
    return found;
  }
}
