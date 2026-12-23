import type { MediaSource } from "../asset-source";
import { MediaType } from "../constants";
import type { VideoNode } from "../element";
import { readMovie } from "../container/movie";
import type { Movie, MovieTrack } from "../container/movie";
import { visualSize } from "../frames/codec";
import { decoderFrames } from "../frames/decoder-frames";
import { elementFrames } from "../frames/element-frames";
import { FrameOrder } from "../frames/frame-order";
import { trackPicture, storedAt, unturned } from "../frames/geometry";
import type { FrameSource } from "../frames/picture";
import { PictureCanvas } from "../frames/pixels";
import { fileSound, movieSound } from "../sound/sound-media";
import type { SoundMedia } from "../sound/sound-media";
import { editedParts } from "./edits";
import { compare } from "../../media/time/arithmetic";
import { secondsOfTime } from "../../media/core-media-time";
import { endOf, ticks, toTrack } from "./timeline";
import type { Timeline } from "./timeline";

/** The pictures of one video track of a movie. */
export interface VideoMedia {
  readonly movie: Movie;
  readonly track: MovieTrack;
  readonly width: number;
  readonly height: number;
  frames(): Promise<FrameSource>;
}
/** A track to read, with what it shows over its whole length. */
export type TrackTimeline =
  | { readonly kind: "video"; readonly parts: Timeline<VideoMedia> }
  | { readonly kind: "sound"; readonly parts: Timeline<SoundMedia> };

interface OpenedFile {
  readonly file: Blob;
  readonly movie: Movie | undefined;
  readonly tracks: Map<number, Promise<TrackTimeline | undefined>>;
}
export interface LibraryHost {
  createSilentVideo(): VideoNode;
}

/** The end of the last picture, in ticks. */
function mediaTicks({ samples }: MovieTrack): number {
  let end = 0;
  for (let index = 0; index < samples.count; index++)
    end = Math.max(end, (samples.presentation[index] ?? 0) + (samples.duration[index] ?? 0));
  return end;
}

/** The movie files that are being read, and the timelines of their tracks. */
export class MediaLibrary {
  readonly #files = new WeakMap<MediaSource, Promise<OpenedFile | undefined>>();
  constructor(private readonly host: LibraryHost) {}

  /** What a track shows; undefined for media that is no file here or a format that is not read. */
  async track(source: MediaSource, id: number, type: string): Promise<TrackTimeline | undefined> {
    const opened = await this.#open(source);
    if (!opened) return undefined;
    let track = opened.tracks.get(id);
    if (!track) {
      track = this.#read(source, opened, id, type);
      opened.tracks.set(id, track);
    }
    return track;
  }
  async movie(source: MediaSource): Promise<Movie | undefined> {
    return (await this.#open(source))?.movie;
  }

  #open(source: MediaSource): Promise<OpenedFile | undefined> {
    let opened = this.#files.get(source);
    if (!opened) {
      opened = source.file().then(
        async (file) => file && { file, movie: await readMovie(file), tracks: new Map() },
        () => undefined,
      );
      this.#files.set(source, opened);
    }
    return opened;
  }
  async #read(
    source: MediaSource,
    { file, movie }: OpenedFile,
    id: number,
    type: string,
  ): Promise<TrackTimeline | undefined> {
    const track = movie?.tracks.find((entry) => entry.id === id);
    if (type === MediaType.Audio) {
      const parts =
        movie && track ? await movieSound(movie, track, file.size) : await fileSound(file);
      return parts.length ? { kind: "sound", parts } : undefined;
    }
    if (type !== MediaType.Video || !movie || !track?.samples.count) return undefined;
    return { kind: "video", parts: this.#video(source, movie, track) };
  }
  #video(source: MediaSource, movie: Movie, track: MovieTrack): Timeline<VideoMedia> {
    const media: VideoMedia = {
      movie,
      track,
      ...visualSize(track),
      frames: async () =>
        (await decoderFrames(movie, track)) ??
        storedAt(
          unturned(
            elementFrames(() => this.host.createSilentVideo(), await source.href(), {
              order: new FrameOrder(track.samples),
              timely: (work) => source.timely(work),
              seconds: (at) => {
                const time = ticks(at, track.timescale);
                const part =
                  parts.find(({ media: shown, from }) => shown && compare(time, endOf(from)) < 0) ??
                  parts[0];
                return part ? secondsOfTime(toTrack(part, time)) : 0;
              },
            }),
            trackPicture(track).transform,
            new PictureCanvas(),
          ),
          visualSize(track),
        ),
    };
    const parts = editedParts(movie, track, mediaTicks(track), media);
    return parts;
  }
}
