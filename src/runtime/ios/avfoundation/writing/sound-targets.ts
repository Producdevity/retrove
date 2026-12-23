import type { TimedSamples } from "../container/writing/timed-samples";
import { linearEntry } from "../container/writing/sound-entry";
import type { PcmOutput } from "../settings/pcm";
import { ticks } from "../timeline/timeline";

/** What takes the sound of a track, as interleaved frames that follow one another. */
export interface SoundTarget {
  readonly rate: number;
  readonly channels: number;
  readonly ready: boolean;
  /** `start` is the place of the first frame on the app's clock, in frames. */
  write(samples: Float64Array, start: number): Promise<void>;
  finish(): Promise<void>;
  close(): void;
}

/** Uncompressed sound in a movie. */
export class PcmTarget implements SoundTarget {
  readonly ready = true;
  readonly rate: number;
  readonly channels: number;
  readonly #description: number;
  constructor(
    private readonly output: PcmOutput,
    private readonly samples: TimedSamples,
  ) {
    this.rate = output.rate;
    this.channels = output.channels;
    this.#description = samples.track.describe(linearEntry(output.format));
  }
  async write(samples: Float64Array, start: number): Promise<void> {
    if (!samples.length) return;
    this.samples.add({
      // A Blob keeps long sound out of the memory of the page's scripts.
      data: new Blob([Uint8Array.from(this.output.encode(samples))]),
      count: samples.length / this.channels,
      presentation: ticks(start, Math.round(this.rate)),
      duration: 1,
      key: true,
      description: this.#description,
    });
  }
  finish = (): Promise<void> => Promise.resolve();
  close = (): void => undefined;
}
