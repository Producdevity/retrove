import { compare, scaleBetween } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import type { MovieEdit } from "../container/movie";
import { box } from "../container/writing/boxes";
import type { MovieFile, TrackFile, TrackShape } from "../container/writing/movie-file";
import { FrameOrder } from "../frames/frame-order";
import type { VideoMedia } from "../timeline/library";
import { endOf, isEmpty, ticks, ticksAt } from "../timeline/timeline";
import type { Part, Timeline } from "../timeline/timeline";

/** Ticks for tracks whose parts have different clocks or speeds. */
const COMMON_TIMESCALE = 90000;

type Shown = Part<VideoMedia> & { readonly media: VideoMedia };
const isShown = (part: Part<VideoMedia>): part is Shown => part.media !== undefined;

/** The clock of the parts if they share one and none changes its speed. */
function clockOf(parts: readonly Shown[]): number {
  const [first] = parts,
    timescale = first?.media.track.timescale ?? COMMON_TIMESCALE,
    plain = parts.every(
      ({ media, from, to }) =>
        media.track.timescale === timescale &&
        (isEmpty(from) || !compare(from.duration, to.duration)),
    );
  return plain ? timescale : COMMON_TIMESCALE;
}

/** The samples from the key frame that a part needs to its last picture, in decoding order. */
function neededSamples({ media, from }: Shown): readonly [number, number] {
  const { samples, timescale } = media.track,
    order = new FrameOrder(samples),
    first = order.at(ticksAt(from.start, timescale)),
    last = isEmpty(from) ? first : order.at(Math.max(0, ticksAt(endOf(from), timescale) - 1));
  let [start, end] = [samples.count, 0];
  for (let position = first; position <= last; position++) {
    const sample = order.sample(position) ?? 0;
    start = Math.min(start, order.key(sample));
    end = Math.max(end, sample);
  }
  return [start, end];
}

/**
 * Puts the samples of one part into the track as they are, and returns the edit that shows only
 * what the part does.
 */
function copyPart(track: TrackFile, part: Shown, scale: number): MovieEdit {
  const { media, from, to } = part,
    { samples, timescale, description } = media.track,
    [start, end] = neededSamples(part),
    keys = samples.keys && new Set(samples.keys),
    base = track.duration,
    origin = samples.decode[start] ?? 0,
    held = isEmpty(from);
  /** A time of the media on the clock of the track, at the speed of the part. */
  const placed = (value: number): number => {
    const passed: Time = ticks(value - origin, timescale),
      paced = held ? passed : scaleBetween(passed, from.duration, to.duration);
    return ticksAt(paced, track.shape.timescale);
  };
  const { file } = media.movie,
    entry = track.describe(box(description.name, description.body));
  let latest = 0;
  for (let sample = start; sample <= end; sample++) {
    const decode = samples.decode[sample] ?? 0,
      at = samples.at[sample] ?? 0,
      bytes = samples.bytes[sample] ?? 0,
      begins = placed(decode),
      shown = placed(samples.presentation[sample] ?? 0);
    latest = Math.max(
      latest,
      placed((samples.presentation[sample] ?? 0) + (samples.duration[sample] ?? 0)),
    );
    const ends = placed(decode + (samples.duration[sample] ?? 0));
    track.add({
      data: file.slice(at, at + bytes),
      count: 1,
      bytes,
      // What follows is decoded after the last picture of this part, so that the two cannot mix.
      duration: sample === end ? Math.max(ends, latest) - begins : ends - begins,
      shift: shown - begins,
      key: keys?.has(sample) ?? true,
      description: entry,
    });
  }
  return {
    start: base + placed(ticksAt(from.start, timescale)),
    duration: ticksAt(to.duration, scale),
    rate: held ? 0 : 1,
  };
}

/** Copies the pictures of a timeline into a movie file without decoding them. */
export function copyVideo(
  file: MovieFile,
  timeline: Timeline<VideoMedia>,
  shape: Omit<TrackShape, "handler" | "timescale">,
): void {
  const parts = timeline.filter(isShown);
  if (!parts.length) return;
  const track = file.addTrack({ ...shape, handler: "vide", timescale: clockOf(parts) }),
    edits: MovieEdit[] = [];
  for (const part of timeline) {
    if (isShown(part)) edits.push(copyPart(track, part, file.timescale));
    else
      edits.push({
        start: undefined,
        duration: ticksAt(part.to.duration, file.timescale),
        rate: 1,
      });
  }
  track.edits = edits;
}
