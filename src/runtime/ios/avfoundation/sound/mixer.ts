import type { TimelineSound } from "./timeline-sound";
import { joined } from "./timeline-sound";
import type { FrameRange } from "./timeline-sound";
import type { VolumeCurve } from "./volume";

/** Changes the sound of a track before it is mixed, as an audio processing tap does. */
export type ProcessSound = (samples: Float64Array, start: number) => Promise<Float64Array>;
export interface MixedTrack {
  readonly sound: TimelineSound;
  readonly volume: VolumeCurve;
  readonly process?: ProcessSound | undefined;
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
      const read = await sound.read(start, count),
        samples = process ? await process(read, start) : read;
      for (let frame = 0; frame < count; frame += VOLUME_FRAMES) {
        const gain = volume.at((start + frame) / this.rate),
          end = Math.min(count, frame + VOLUME_FRAMES) * this.channels;
        for (let index = frame * this.channels; index < end; index++)
          mixed[index] = (mixed[index] ?? 0) + (samples[index] ?? 0) * gain;
      }
    }
    return mixed;
  }
  close(): void {
    for (const { sound } of this.tracks) sound.close();
  }
}
