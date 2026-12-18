import type { AssetSource } from "./asset-source";
import type { TrackInfo } from "./track-probe";
import type { ItemMedia } from "./item-media";
import type { PlayerControl } from "./player-control";

export interface AssetState {
  readonly url: number;
  readonly source: AssetSource;
  /** AVAssetTrack objects, created when the metadata has loaded. */
  tracks: number[];
}
export interface TrackState {
  readonly asset: number;
  readonly info: TrackInfo;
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
  readonly items = new Map<number, ItemState>();
  readonly players = new Map<number, PlayerControl>();
  readonly layers = new Map<number, LayerState>();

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
