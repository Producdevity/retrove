import type { Movie, MovieTrack } from "../container/movie";
import { ticks } from "./timeline";
import type { Part } from "./timeline";

/** What the edit list of a movie track shows of `media`, which lasts `length` ticks. */
export function editedParts<Media>(
  movie: Pick<Movie, "timescale">,
  { edits, timescale }: Pick<MovieTrack, "edits" | "timescale">,
  length: number,
  media: Media,
): Part<Media>[] {
  const all = {
    start: ticks(0, timescale),
    duration: ticks(length, timescale),
  };
  if (!edits.length) return [{ media, from: all, to: all }];
  let passed = 0;
  return edits.flatMap(({ start, duration, rate }): Part<Media>[] => {
    const rest = start === undefined ? 0 : Math.max(0, length - start),
      whole = !duration && start !== undefined,
      shown = whole ? (rest * movie.timescale) / timescale : duration;
    if (shown <= 0) return [];
    const to = {
      start: ticks(passed, movie.timescale),
      duration: whole ? ticks(rest, timescale) : ticks(duration, movie.timescale),
    };
    passed += shown;
    if (start === undefined) return [{ media: undefined, from: to, to }];
    // The clocks of the movie and the media differ, so a cut can seem to end after the media.
    const wanted = Math.round((shown * timescale * rate) / movie.timescale);
    const from = {
      start: ticks(start, timescale),
      duration: rate ? ticks(Math.min(rest, wanted), timescale) : ticks(0, timescale),
    };
    const cut = rate === 1 && wanted > rest;
    return [{ media, from, to: cut ? { ...to, duration: from.duration } : to }];
  });
}
