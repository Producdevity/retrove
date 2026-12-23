import { MediaType } from "../constants";
import type { ReadingContext } from "../reading/context";
import { ZERO_TIME } from "../../media/time/rational";
import { ticks } from "../timeline/timeline";
import type { Span } from "../timeline/timeline";
import { CMTimeFlags } from "../../media/core-media-time";
import { playableMovie } from "./play-movie";
import type { SoundLayer } from "../mixing/mix-tracks";
import type { VideoLayer } from "./play-movie";

const WHOLE: Span = {
  start: ZERO_TIME,
  duration: { ...ticks(0, 1), flags: CMTimeFlags.Valid | CMTimeFlags.PositiveInfinity },
};

/** What a player item of these tracks shows with an audio mix, or undefined when one cannot be read. */
export async function itemMovie(
  context: ReadingContext,
  tracks: readonly number[],
  mix: number,
): Promise<Blob | undefined> {
  let video: VideoLayer | undefined;
  const sounds: SoundLayer[] = [];
  for (const track of tracks) {
    const info = context.registry.tracks.get(track)?.info;
    if (info?.mediaType !== MediaType.Video && info?.mediaType !== MediaType.Audio) continue;
    const found = await context.timeline(track);
    if (!found) return undefined;
    if (!found.parts.length) continue;
    // Players show the first video track alone unless a video composition puts several together.
    if (found.kind === "video") video ??= { parts: found.parts, transform: info.transform };
    else sounds.push({ parts: found.parts, ...context.mixes.track(mix, info.id) });
  }
  return playableMovie(context, video, sounds, WHOLE);
}
