import type { MediaSource } from "./asset-source";
import type { Time } from "./time";
import type { TrackTimeline } from "./timeline/library";
import type { TrackInfo } from "./track-probe";
import type { ItemMedia } from "./item-media";
import type { PlayerControl } from "./player-control";

export interface AssetState {
  readonly url: number;
  readonly source: MediaSource;
  /** AVAssetTrack objects, created when the metadata has loaded. */
  tracks: number[];
  /** Other objects that go away with the asset. */
  readonly owned: number[];
}
export interface TrackState {
  readonly asset: number;
  readonly info: TrackInfo;
  /** What a composition put into its track; the track of a file is read from there. */
  readonly timeline?: () => Promise<TrackTimeline | undefined>;
  /** AVAssetTrackSegment objects, created when first asked for. */
  readonly segments: number[];
  /** Retained CMFormatDescription objects, made when first asked for. */
  descriptions?: readonly number[];
}
export interface SegmentState {
  readonly start: number;
  readonly duration: number;
}
export interface ItemTrackState {
  readonly assetTrack: number;
  enabled: boolean;
}
export interface ItemState {
  readonly asset: number;
  readonly media: ItemMedia;
  /** What apps see: it changes only inside will/didChangeValue. */
  status: number;
  error: number;
  likelyToKeepUp: boolean;
  bufferEmpty: boolean;
  bufferFull: boolean;
  forwardEnd: Time;
  reverseEnd: Time;
  /** Retained objects the app stored on the item, by property name. */
  readonly props: Map<string, number>;
  seekWaitsForComposition: boolean;
  /** The chosen track of each media selection group, by characteristic. */
  readonly selected: Map<string, number>;
  /** Retained AVPlayerItemOutput objects. */
  outputs: number[];
  /** AVPlayerItemTrack objects, created once the asset's tracks are known. */
  tracks: number[];
}
export interface LayerState {
  player: number;
  gravity: string;
  ready: boolean;
  unsubscribe: (() => void) | undefined;
}

/** The AVFoundation objects the host tracks, by pointer. */
export class AvRegistry {
  readonly assets = new Map<number, AssetState>();
  readonly tracks = new Map<number, TrackState>();
  readonly segments = new Map<number, SegmentState>();
  readonly itemTracks = new Map<number, ItemTrackState>();
  readonly items = new Map<number, ItemState>();
  readonly players = new Map<number, PlayerControl>();
  readonly layers = new Map<number, LayerState>();

  /** Told of an item whose outputs changed, once an app has made one. */
  outputsChanged: (item: number) => void = () => undefined;

  asset(pointer: number): AssetState {
    const state = this.assets.get(pointer);
    if (!state) throw new Error("AVURLAsset has not been initialized with a URL.");
    return state;
  }
  item(pointer: number): ItemState {
    const state = this.items.get(pointer);
    if (!state) throw new Error("AVPlayerItem has not been initialized with an asset.");
    return state;
  }
  player(pointer: number): PlayerControl {
    const state = this.players.get(pointer);
    if (!state) throw new Error("AVPlayer has not been initialized.");
    return state;
  }
}
