import { MovieFile } from "../container/writing/movie-file";
import { trackPicture } from "../frames/geometry";
import type { ReadingContext } from "../reading/context";
import { mixTracks } from "../mixing/mix-tracks";
import type { SoundLayer } from "../mixing/mix-tracks";
import type { VideoMedia } from "../timeline/library";
import type { Span, Timeline } from "../timeline/timeline";
import { copyVideo } from "./copy-video";
import { addSound } from "./render-sound";
import type { SoundOutput } from "./render-sound";
import type { TrackTransform } from "../track-probe";

const MOVIE_TIMESCALE = 90000;
const MAX_RATE = 48000;
const STEREO = 2;
const TYPE = "video/quicktime";

export interface VideoLayer {
  readonly parts: Timeline<VideoMedia>;
  /** Taken from the first picture unless a composition says it. */
  readonly transform?: TrackTransform;
}
/** Tracks as one mixed sound, in the best of their formats that players take. */
export async function mixedSound(
  context: Pick<ReadingContext, "host" | "maker">,
  layers: readonly SoundLayer[],
  span: Span,
): Promise<SoundOutput | undefined> {
  const media = layers.flatMap(({ parts }) => parts.flatMap((part) => part.media ?? []));
  if (!media.length) return undefined;
  const rate = Math.min(MAX_RATE, Math.max(...media.map((sound) => sound.rate))),
    channels = Math.min(STEREO, Math.max(...media.map((sound) => sound.channels))),
    mixer = await mixTracks(context, layers, span, { rate, channels });
  return { mixer, rate, channels, frames: mixer.range?.end ?? 0 };
}

/**
 * A movie file that a video element plays for tracks that no file holds together. The pictures
 * are copied and not encoded again; the sound is mixed and stored without compression.
 */
export async function playableMovie(
  context: Pick<ReadingContext, "host" | "maker">,
  video: VideoLayer | undefined,
  sounds: readonly SoundLayer[],
  span: Span,
): Promise<Blob> {
  const file = new MovieFile("movie", MOVIE_TIMESCALE),
    first = video?.parts.find(({ media }) => media)?.media;
  if (video && first) {
    const { width, height, transform } = trackPicture(first.track);
    copyVideo(file, video.parts, { width, height, transform: video.transform ?? transform });
  }
  const sound = await mixedSound(context, sounds, span);
  if (sound)
    try {
      await addSound(file, sound);
    } finally {
      await sound.mixer.close();
    }
  return file.finish(TYPE);
}
