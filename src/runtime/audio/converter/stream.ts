const MONO = 1;
const STEREO = 2;

/** Mono is copied to both channels and stereo is averaged; other counts must match. */
export function mixChannels(samples: Float64Array, from: number, to: number): Float64Array {
  if (from === to) return samples;
  const frames = samples.length / from,
    mixed = new Float64Array(frames * to);
  for (let frame = 0; frame < frames; frame++)
    if (from === MONO && to === STEREO) {
      mixed[frame * to] = samples[frame] ?? 0;
      mixed[frame * to + 1] = samples[frame] ?? 0;
    } else
      mixed[frame] = ((samples[frame * from] ?? 0) + (samples[frame * from + 1] ?? 0)) / STEREO;
  return mixed;
}

export function supportedMix(from: number, to: number): boolean {
  return from === to || (from === MONO && to === STEREO) || (from === STEREO && to === MONO);
}

/**
 * Linear-interpolation sample-rate converter fed incrementally. Input the next output
 * frame does not need yet stays held, so the phase is continuous across calls.
 */
export class ConversionStream {
  readonly #ratio: number;
  #held = new Float64Array();
  /** Output frames produced since the last reset, and input frames dropped since then. */
  #produced = 0;
  #dropped = 0;
  constructor(
    inputRate: number,
    outputRate: number,
    private readonly inputChannels: number,
    readonly outputChannels: number,
  ) {
    this.#ratio = inputRate / outputRate;
  }

  get heldFrames(): number {
    return this.#held.length / this.outputChannels;
  }
  reset(): void {
    this.#held = new Float64Array();
    this.#produced = 0;
    this.#dropped = 0;
  }
  push(samples: Float64Array): void {
    const mixed = mixChannels(samples, this.inputChannels, this.outputChannels),
      joined = new Float64Array(this.#held.length + mixed.length);
    joined.set(this.#held);
    joined.set(mixed, this.#held.length);
    this.#held = joined;
  }

  /** Held input frames an output frame, counted from the next one, reads up to and including. */
  #lastInput(output: number): number {
    const position = (this.#produced + output) * this.#ratio - this.#dropped,
      index = Math.floor(position);
    return index + (position > index ? 1 : 0);
  }
  /** Input frames still missing to produce `outputFrames` more output frames. */
  missing(outputFrames: number): number {
    return Math.max(0, this.#lastInput(outputFrames - 1) + 1 - this.heldFrames);
  }

  /** Produces up to `limit` output frames from the input held so far. */
  pull(limit: number): Float64Array {
    const channels = this.outputChannels;
    let count = 0;
    while (count < limit && this.#lastInput(count) < this.heldFrames) count++;
    const output = new Float64Array(count * channels);
    for (let frame = 0; frame < count; frame++) {
      const position = (this.#produced + frame) * this.#ratio - this.#dropped,
        index = Math.floor(position),
        weight = position - index;
      for (let channel = 0; channel < channels; channel++) {
        const value = this.#held[index * channels + channel] ?? 0,
          next = weight > 0 ? (this.#held[(index + 1) * channels + channel] ?? value) : value;
        output[frame * channels + channel] = value + (next - value) * weight;
      }
    }
    this.#produced += count;
    const drop = Math.min(
      this.heldFrames,
      Math.max(0, Math.floor(this.#produced * this.#ratio - this.#dropped)),
    );
    this.#held = this.#held.slice(drop * channels);
    this.#dropped += drop;
    return output;
  }
}
