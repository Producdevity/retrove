import type { SampleReader } from "./sample-reader";

const MONO = 1;
const INTERPOLATED_FRAMES = 2;

/** Reads a file sequentially at a client sample rate and channel count. */
export class ClientStream {
  /** File frame of the last seek, and the client frames delivered since. */
  #origin = 0;
  #delivered = 0;
  #step = 1;
  constructor(private readonly source: SampleReader) {}

  /** The next file frame to be read. */
  get position(): number {
    return Math.min(
      Math.max(this.source.frames, this.#origin),
      Math.round(this.#origin + this.#delivered * this.#step),
    );
  }
  seek(frame: number): void {
    this.#origin = frame;
    this.#delivered = 0;
  }
  setRate(rate: number): void {
    this.seek(this.position);
    this.#step = this.source.format.rate / rate;
  }
  async read(limit: number, channels: number): Promise<Float32Array> {
    const { source } = this,
      step = this.#step;
    const left = Math.ceil((source.frames - this.#origin) / step) - this.#delivered,
      count = Math.max(0, Math.min(limit, left));
    if (!count) return new Float32Array();
    const at = (index: number) => this.#origin + (this.#delivered + index) * step;
    const first = Math.floor(at(0)),
      end = Math.min(source.frames, Math.floor(at(count - 1)) + INTERPOLATED_FRAMES);
    const samples = await source.read(first, end - first),
      stored = source.format.channels,
      output = new Float32Array(count * channels);
    for (let index = 0; index < count; index++) {
      const exact = at(index) - first,
        frame = Math.floor(exact),
        next = Math.min(frame + 1, end - first - 1);
      for (let channel = 0; channel < channels; channel++) {
        // Core Audio copies mono to every channel and otherwise matches channels by index.
        const from = stored === MONO ? 0 : channel;
        if (from >= stored) continue;
        const value = samples[frame * stored + from] ?? 0,
          following = samples[next * stored + from] ?? 0;
        output[index * channels + channel] = value + (following - value) * (exact - frame);
      }
    }
    this.#delivered += count;
    return output;
  }
}
