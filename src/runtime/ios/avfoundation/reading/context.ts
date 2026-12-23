import type { AvHost } from "../host";
import type { AvRegistry } from "../state";
import { PictureCanvas } from "../frames/pixels";
import { AudioMixes } from "../mixing/audio-mix-state";
import { MediaLibrary } from "../timeline/library";
import type { TrackTimeline } from "../timeline/library";
import { VideoCompositions } from "../compositing/plans";
import { PlaybackLogs } from "../logs/playback-logs";
import { Selections } from "../selection/selection-state";
import { MetadataItems } from "../metadata/item-state";
import { SampleMaker } from "./make-samples";

/** What the classes that read, compose and write media share. */
export interface ReadingContext {
  readonly host: AvHost;
  readonly registry: AvRegistry;
  readonly library: MediaLibrary;
  readonly canvas: PictureCanvas;
  readonly maker: SampleMaker;
  readonly mixes: AudioMixes;
  readonly compositions: VideoCompositions;
  readonly selections: Selections;
  readonly logs: PlaybackLogs;
  readonly metadata: MetadataItems;
  /** What an AVAssetTrack shows; undefined when it cannot be read. */
  timeline(track: number): Promise<TrackTimeline | undefined>;
}

const contexts = new WeakMap<AvRegistry, ReadingContext>();

/** The one context of a runtime, whichever class asks for it first. */
export function readingContext(host: AvHost, registry: AvRegistry): ReadingContext {
  const known = contexts.get(registry);
  if (known) return known;
  const canvas = new PictureCanvas(),
    library = new MediaLibrary(host);
  const context: ReadingContext = {
    host,
    registry,
    library,
    canvas,
    maker: new SampleMaker(host.media(), canvas),
    mixes: new AudioMixes(host),
    compositions: new VideoCompositions(host),
    selections: new Selections({ host, registry, library }),
    logs: new PlaybackLogs(host),
    metadata: new MetadataItems(host, () => host.media().host),
    async timeline(pointer) {
      const track = registry.tracks.get(pointer);
      if (!track) return undefined;
      if (track.timeline) return track.timeline();
      const source = registry.assets.get(track.asset)?.source;
      return source && library.track(source, track.info.id, track.info.mediaType);
    },
  };
  contexts.set(registry, context);
  return context;
}
