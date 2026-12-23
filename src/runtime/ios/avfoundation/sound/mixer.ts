import type { TimelineSound } from "./timeline-sound";
import { joined } from "./timeline-sound";
import type { FrameRange } from "./timeline-sound";
import type { VolumeCurve } from "./volume";

/** Changes the sound of a track before it is mixed, as an audio processing tap does. */
export interface SoundProcess {
  /** Whether it gets the sound at the volume of the mix. */
  readonly afterVolume: boolean;
  run(samples: Float64Array, start: number): Promise<Float64Array>;
  close(): Promise<void>;
}
export interface MixedTrack {
  readonly sound: TimelineSound;
  readonly volume: VolumeCurve;
  readonly process?: SoundProcess | undefined;
}
/** How many frames share one volume, so that ramps have no audible steps. */
const VOLUME_FRAMES = 64;

/** Adds the sound of tracks up at their volumes. */
export class SoundMixer {
  constructor(
    private readonly tracks: readonly MixedTrack[],
    private readonly rate: number,
    private readonly channels: number,
  ) {}
  /** From the first sound of any track to the last. */
  get range(): FrameRange | undefined {
    const ranges = joined(this.tracks.flatMap(({ sound }) => sound.ranges)),
      [first] = ranges,
      last = ranges.at(-1);
    return first && last && { start: first.start, end: last.end };
  }
  async read(start: number, count: number): Promise<Float64Array> {
    const mixed = new Float64Array(count * this.channels);
    for (const { sound, volume, process } of this.tracks) {
      let samples = await sound.read(start, count);
      if (process && !process.afterVolume) samples = await process.run(samples, start);
      this.#scale(samples, start, volume);
      if (process?.afterVolume) samples = await process.run(samples, start);
      for (let index = 0; index < mixed.length; index++)
        mixed[index] = (mixed[index] ?? 0) + (samples[index] ?? 0);
    }
    return mixed;
  }
  async close(): Promise<void> {
    for (const { sound, process } of this.tracks) {
      sound.close();
      await process?.close();
    }
  }
  #scale(samples: Float64Array, start: number, volume: VolumeCurve): void {
    if (volume.plain) return;
    const { channels, rate } = this,
      step = VOLUME_FRAMES * channels;
    for (let at = 0; at < samples.length; at += step) {
      const gain = volume.at((start + at / channels) / rate),
        end = Math.min(samples.length, at + step);
      for (let index = at; index < end; index++) samples[index] = (samples[index] ?? 0) * gain;
    }
  }
}
