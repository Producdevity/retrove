import { secondsOfTime } from "../../media/core-media-time";
import { copyVideo } from "../composition/copy-video";
import { AvError } from "../constants";
import { MovieFile } from "../container/writing/movie-file";
import type { TimedSamples } from "../container/writing/timed-samples";
import { MediaFailure } from "../element";
import { tagBoxes } from "../metadata/write-tags";
import type { ReadingContext } from "../reading/context";
import type { PictureSettings } from "../settings/picture-settings";
import { clip, endOf } from "../timeline/timeline";
import type { FileKind } from "../writing/file-types";
import { VIDEO_TIMESCALE } from "../writing/packet-sink";
import { encodePictures } from "./export-pictures";
import type { Progress } from "./export-pictures";
import { copySound, mixSound } from "./export-sound";
import type { SoundRequest } from "./export-sound";
import { exportSource } from "./export-source";
import type { ExportRequest, ExportSource } from "./export-source";
import { PASSTHROUGH, presetPictures, soundRate } from "./presets";

const BYTE_BITS = 8;
const STEREO = 2;
/** The share of a limited file that pictures may take, less what describes the samples. */
const USABLE = 0.95;
const LEAST_RATE = 16_000;
/** Work with pictures and with sound, as shares of the progress. */
const PICTURE_SHARE = 0.9;

/** Makes the pictures small enough for a file that the app limits. */
function limited(settings: PictureSettings, seconds: number, limit: number, sound: number) {
  const rate = ((limit * BYTE_BITS) / seconds) * USABLE - sound;
  return limit
    ? { ...settings, bitRate: Math.max(LEAST_RATE, Math.min(settings.bitRate, Math.round(rate))) }
    : settings;
}

/** Puts the tracks into a file as they are. */
async function copyTracks(
  movie: MovieFile,
  { pictures, sounds, span }: ExportSource,
  kind: FileKind,
): Promise<TimedSamples[]> {
  const [layer] = pictures?.layers ?? [];
  if (pictures && layer && kind.video) {
    const { size, transform } = pictures;
    copyVideo(movie, clip(layer.parts, span), { ...size, ...(transform ? { transform } : {}) });
  }
  const tracks: TimedSamples[] = [];
  for (const sound of sounds) {
    const copy = await copySound(sound, span);
    if (!copy)
      throw new MediaFailure(
        AvError.OperationNotSupportedForAsset,
        "The sound cannot be copied into such a file",
      );
    tracks.push(copy);
  }
  return tracks;
}

/** The file that an export session makes. */
export async function exportMovie(
  context: ReadingContext,
  request: ExportRequest,
  kind: FileKind,
  options: { readonly streamed: boolean; readonly progress: Progress },
): Promise<Blob> {
  const { preset, limit } = request,
    { progress } = options,
    source = await exportSource(context, request),
    { span, pictures, sounds } = source;
  if (!kind.movie) throw new MediaFailure(AvError.Unknown, "The file type is not a movie");
  const movie = new MovieFile(kind.movie, VIDEO_TIMESCALE),
    session = { start: span.start, end: endOf(span) },
    tracks: TimedSamples[] = [];
  const shows = kind.video && pictures;
  if (preset === PASSTHROUGH) tracks.push(...(await copyTracks(movie, source, kind)));
  else {
    if (shows) {
      const wanted = presetPictures(preset, pictures.size, pictures.frameRate),
        seconds = secondsOfTime(span.duration),
        rate = sounds.length ? soundRate(preset, STEREO) : 0,
        settings = limited(wanted, seconds, limit, rate);
      tracks.push(
        await encodePictures(pictures, span, settings, (share) => progress(share * PICTURE_SHARE)),
      );
    }
    const begun = shows ? PICTURE_SHARE : 0,
      sound: SoundRequest = {
        layers: sounds,
        span,
        pcm: kind.pcm,
        bitRate: (channels) => soundRate(preset, channels),
      },
      [only, ...others] = sounds,
      made =
        (only && !others.length ? await copySound(only, span) : undefined) ??
        (await mixSound(context, sound, (share) => progress(begun + share * (1 - begun))));
    if (made) tracks.push(made);
  }
  for (const samples of tracks) {
    samples.finish(session, movie.timescale);
    movie.tracks.push(samples.track);
  }
  if (!movie.tracks.length)
    throw new MediaFailure(AvError.InvalidSourceMedia, "The asset has nothing for such a file");
  movie.extra = tagBoxes(request.tags ?? [], kind.movie);
  progress(1);
  return movie.finish(kind.mime, options.streamed);
}
