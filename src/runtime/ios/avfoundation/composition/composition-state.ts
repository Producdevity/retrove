import { secondsOfTime } from "../../media/core-media-time";
import { maximum } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import type { AssetInfo, MediaSource } from "../asset-source";
import { AvError, KeyStatus, MediaType } from "../constants";
import { MediaFailure } from "../element";
import type { ReadingContext } from "../reading/context";
import { Instances, releaseAll } from "../reading/instances";
import { durationOf, place, ticks } from "../timeline/timeline";
import type { Part, Timeline } from "../timeline/timeline";
import type { TrackTimeline, VideoMedia } from "../timeline/library";
import type { SoundMedia } from "../sound/sound-media";
import { IDENTITY_TRANSFORM, UNDETERMINED_LANGUAGE } from "../track-probe";
import type { TrackInfo, TrackTransform } from "../track-probe";
import type { TrackState } from "../state";

/** The track that a part of a composition track shows. */
export interface SegmentSource {
  /** The AVAsset, which its user retains, and the AVAssetTrack that it keeps. */
  readonly asset: number;
  readonly track: number;
}
export type SourceParts = Timeline<SegmentSource>;

export interface CompositionTrack {
  readonly id: number;
  readonly mediaType: string;
  parts: SourceParts;
  /** Zero until the app or the first insertion sets it. */
  timescale: number;
  transform: TrackTransform;
  volume: number;
  language: string | undefined;
  extendedLanguage: string | undefined;
}
export interface Composition {
  readonly source: CompositionSource;
  /** The size that the app set. */
  size: { readonly width: number; readonly height: number } | undefined;
}
const DEFAULT_TIMESCALE = 600;
const ZERO = ticks(0, 1);

/** The media of a composition, which is its tracks at the moment something asks. */
export class CompositionSource implements MediaSource {
  readonly status = KeyStatus.Loaded;
  readonly failure = undefined;
  readonly #urls: string[] = [];
  constructor(
    private readonly context: ReadingContext,
    private readonly compositions: Compositions,
    private readonly self: number,
  ) {}
  async load(): Promise<AssetInfo> {
    const { width, height } = this.compositions.size(this.self);
    return {
      duration: secondsOfTime(this.compositions.duration(this.self)),
      width,
      height,
      tracks: [],
      playable: true,
    };
  }
  /** Makes the movie anew, as the tracks can have changed since the last item was made. */
  async href(): Promise<string> {
    const { itemMovie } = await import("./item-movie"),
      movie = await itemMovie(this.context, this.compositions.trackPointers(this.self), 0);
    if (!movie) throw new MediaFailure(AvError.DecoderNotFound, "A track cannot be read");
    const url = URL.createObjectURL(movie);
    this.#urls.push(url);
    return url;
  }
  picture = async () => undefined;
  file = async () => undefined;
  isLocal = async () => true;
  timely = <Result>(work: () => Promise<Result>): Promise<Result> => work();
  close(): void {
    for (const url of this.#urls.splice(0)) URL.revokeObjectURL(url);
  }
}

/** The AVComposition objects and the tracks they are made of. */
export class Compositions {
  readonly states = new Instances<Composition>("AVComposition");
  readonly tracks = new Instances<CompositionTrack>("AVCompositionTrack");
  constructor(private readonly context: ReadingContext) {}

  create(self: number): number {
    const source = new CompositionSource(this.context, this, self);
    this.context.registry.assets.set(self, { url: 0, source, tracks: [], owned: [] });
    return this.states.add(self, { source, size: undefined });
  }
  trackPointers(composition: number): readonly number[] {
    return this.context.registry.asset(composition).tracks;
  }
  duration(composition: number): Time {
    return this.trackPointers(composition).reduce(
      (longest, track) => maximum(longest, this.length(track)),
      ZERO,
    );
  }
  length(track: number): Time {
    return durationOf(this.tracks.get(track).parts) ?? ZERO;
  }
  size(composition: number): { width: number; height: number } {
    const { size } = this.states.get(composition);
    if (size) return size;
    const sizes = this.trackPointers(composition).map((track) => this.info(track));
    return {
      width: Math.max(0, ...sizes.map(({ width }) => width)),
      height: Math.max(0, ...sizes.map(({ height }) => height)),
    };
  }
  addTrack(composition: number, mediaType: string, preferredID: number): number {
    const { host, registry } = this.context,
      taken = this.trackPointers(composition).map((track) => this.tracks.get(track).id),
      free = preferredID > 0 && !taken.includes(preferredID),
      id = free ? preferredID : Math.max(0, ...taken) + 1,
      self = host.alloc(host.classNamed("AVMutableCompositionTrack"));
    this.tracks.add(self, {
      id,
      mediaType,
      parts: [],
      timescale: 0,
      transform: IDENTITY_TRANSFORM,
      volume: 1,
      language: undefined,
      extendedLanguage: undefined,
    });
    registry.tracks.set(self, this.#trackState(composition, self));
    registry.asset(composition).tracks.push(self);
    return self;
  }
  async removeTrack(composition: number, track: number): Promise<void> {
    const { host, registry } = this.context,
      state = registry.asset(composition);
    if (!state.tracks.includes(track)) return;
    state.tracks = state.tracks.filter((entry) => entry !== track);
    await host.release(track);
  }
  /** Changes what a track shows, and keeps the assets that it shows then. */
  async setParts(track: number, parts: SourceParts): Promise<void> {
    const { host } = this.context,
      state = this.tracks.get(track),
      previous = assetsOf(state.parts);
    for (const asset of assetsOf(parts)) host.retain(asset);
    state.parts = parts;
    await releaseAll(host, previous);
  }
  async drop(track: number): Promise<void> {
    await releaseAll(this.context.host, assetsOf(this.tracks.take(track)?.parts ?? []));
  }
  info(track: number): TrackInfo {
    const { id, mediaType, parts, timescale, transform, language } = this.tracks.get(track),
      first = parts.find(({ media }) => media)?.media,
      source = first && this.context.registry.tracks.get(first.track)?.info;
    return {
      id,
      mediaType,
      enabled: true,
      width: source?.width ?? 0,
      height: source?.height ?? 0,
      timescale: timescale || source?.timescale || DEFAULT_TIMESCALE,
      duration: secondsOfTime(durationOf(parts) ?? ZERO),
      frameRate: source?.frameRate ?? 0,
      transform,
      dataBytes: 0,
      language: language ?? source?.language ?? UNDETERMINED_LANGUAGE,
    };
  }
  #trackState(composition: number, self: number): TrackState {
    const info = () => this.info(self);
    return {
      asset: composition,
      get info() {
        return info();
      },
      timeline: () => this.timeline(self),
      segments: [],
    };
  }
  /** The media of a track, put together from the tracks that its parts show. */
  async timeline(track: number): Promise<TrackTimeline | undefined> {
    const { mediaType, parts } = this.tracks.get(track);
    if (mediaType !== MediaType.Video && mediaType !== MediaType.Audio) return undefined;
    const video: Part<VideoMedia>[] = [],
      sound: Part<SoundMedia>[] = [];
    for (const { media, from, to } of parts) {
      const shown = media && (await this.context.timeline(media.track));
      if (media && !shown) return undefined;
      if (shown?.kind === "video") video.push(...place(shown.parts, from, to));
      else if (shown) sound.push(...place(shown.parts, from, to));
    }
    return mediaType === MediaType.Video
      ? { kind: "video", parts: video }
      : { kind: "sound", parts: sound };
  }
}
const assetsOf = (parts: SourceParts): number[] =>
  parts.flatMap(({ media }) => (media ? [media.asset] : []));
