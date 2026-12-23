import type { ReadingContext } from "../reading/context";
import { SoundMixer } from "../sound/mixer";
import type { MixedTrack } from "../sound/mixer";
import type { SoundMedia } from "../sound/sound-media";
import { TimelineSound } from "../sound/timeline-sound";
import type { VolumeCurve } from "../sound/volume";
import type { Span, Timeline } from "../timeline/timeline";
import { tapSound } from "./tap-sound";

/** A track to mix, with what an audio mix does to it. */
export interface SoundLayer {
  readonly parts: Timeline<SoundMedia>;
  readonly volume: VolumeCurve;
  /** An MTAudioProcessingTap, or zero. */
  readonly tap: number;
}

/** Mixes tracks at a rate, each through its volume and its processing tap. */
export async function mixTracks(
  { host, maker }: Pick<ReadingContext, "host" | "maker">,
  layers: readonly SoundLayer[],
  span: Span,
  { rate, channels }: { readonly rate: number; readonly channels: number },
): Promise<SoundMixer> {
  const mixed: MixedTrack[] = [];
  for (const { parts, volume, tap } of layers) {
    const sound = new TimelineSound(parts, span, rate, channels),
      end = sound.ranges.at(-1)?.end ?? 0,
      process = await tapSound(host, maker.media, tap, { rate, channels, end });
    mixed.push({ sound, volume, process });
  }
  return new SoundMixer(mixed, rate, channels);
}
