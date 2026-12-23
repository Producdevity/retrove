import type { GuestArguments, HostResult } from "../objc/host";

export type MovieMethod = (self: number, args: GuestArguments) => HostResult | Promise<HostResult>;
/** A method returning a structure through the caller's destination pointer. */
export type MovieStructure = ((self: number, args: GuestArguments, destination: number) => void) & {
  stret: true;
};
import type { MoviePicture } from "./movie-picture";
import { MovieLoading } from "./movie-loading";
import type { MoviePlayback } from "./movie-playback";
import type { ShownPicture } from "./shown-picture";
import type { VideoArchive } from "./video-source";

export const MovieControl = { Hidden: 2, StyleFullscreen: 2 } as const;
export const FULLSCREEN_LAYER = 10000;
export const FINISH_USER_EXITED = 2;
export const FINISH_ERROR = 1;
export const FINISH_ENDED = 0;
export const MOVIE_CLASS = "MPMoviePlayerController";
const SCALING_FITS = ["none", "contain", "cover", "fill"];
const DEFAULT_FIT = "contain";
const MAX_RATE = 4;
export const NO_END_TIME = -1;

export type MovieDiagnostic = (
  level: string,
  area: string,
  message: string,
  details?: unknown,
) => void;
export type MovieArchive = VideoArchive;
/** What AVFoundation does for movies; zero stands for nothing. */
export interface MovieMedia {
  /** The access or error log of a movie from the network. */
  log(kind: "access" | "error", video: HTMLVideoElement): Promise<number>;
  /** The MPTimedMetadata objects for what a stream says right now. */
  metadata(video: HTMLVideoElement): Promise<number>;
  /** Finds a movie that is not part of the app; rejects where there is none. */
  open(url: number): Promise<{
    readonly src: string;
    readonly picture: MoviePicture | undefined;
    readonly local: boolean;
  }>;
  /** A UIImage of the movie at a time, or of the key frame before it. */
  thumbnail(url: number, seconds: number, exact: boolean): Promise<number>;
}
export interface MovieHost {
  hostClass(name: string, parent: string): unknown;
  method(
    className: string,
    classMethod: boolean,
    selector: string,
    implementation: MovieMethod | MovieStructure,
  ): void;
  write(address: number, value: number): void;
  names: ReadonlyMap<string, unknown>;
  alloc(classPointer: unknown): number;
  destroy(pointer: number): void;
  retain(pointer: number): number;
  release(pointer: number): unknown;
  string(value: string): unknown;
  text(pointer: unknown): string;
  send(self: unknown, selector: string, args?: readonly unknown[]): Promise<unknown>;
  /** Runs a task on the main run loop of the app. */
  later(task: () => void | Promise<void>): void;
  ipa: MovieArchive;
  mediaHost: HTMLElement | null | undefined;
  diagnostic: MovieDiagnostic;
  media?: MovieMedia | undefined;
  needsMovieResume?: ((needed: boolean) => void) | undefined;
}
export interface PlayerState {
  view: number;
  url: number;
  rate: number;
  /** The time in seconds at which the movie starts. */
  initialTime: number;
  loading: MovieLoading;
  prepared: boolean;
  scaling: number;
  autoplay: number;
  controls: number;
  repeat: number;
  fullscreen: number;
  source: number;
  needsResume: boolean;
  /** Whether the movie is still being looked for outside the app's bundle. */
  sought: boolean;
  playback: MoviePlayback | null;
  video: HTMLVideoElement | null;
  blobURL: string | null;
  /** The picture of the opened movie in its element. */
  picture: ShownPicture | undefined;
  reason: number | undefined;
  reported: boolean;
  wantsPlay: boolean;
  autoplayed: boolean;
  appAudioSession: boolean;
  lastState: number;
  /** Seconds at which playback ends, or a negative value for the movie's natural end. */
  endTime: number;
  allowsAirPlay: boolean;
  /** The lazily created background view, owned by the player. */
  background: number;
  /** The interval stepping a backward seek, if one is running. */
  seekTimer: ReturnType<typeof setInterval> | undefined;
}
export interface MovieContext {
  host: MovieHost;
  players: Map<number, PlayerState>;
  state(self: number): PlayerState;
  setResume(player: PlayerState, needed: boolean): void;
}

export function newPlayer(host: MovieHost): PlayerState {
  const view = host.names.get("UIView");
  return {
    view: host.alloc(view),
    url: 0,
    rate: 1,
    initialTime: 0,
    loading: new MovieLoading(),
    prepared: false,
    scaling: 1,
    autoplay: 1,
    controls: 1,
    repeat: 0,
    fullscreen: 0,
    source: 0,
    needsResume: false,
    sought: false,
    playback: null,
    video: null,
    blobURL: null,
    picture: undefined,
    reason: undefined,
    reported: false,
    wantsPlay: false,
    autoplayed: false,
    appAudioSession: true,
    lastState: 0,
    endTime: NO_END_TIME,
    allowsAirPlay: true,
    background: 0,
    seekTimer: undefined,
  };
}

export function objectFit(scaling: number): string {
  return SCALING_FITS[scaling] ?? DEFAULT_FIT;
}
export function validRate(rate: number): boolean {
  return Number.isFinite(rate) && rate > 0 && rate <= MAX_RATE;
}

/** Lets go of the element of a movie. */
export function dropVideo(player: PlayerState): void {
  player.playback?.close();
  player.playback = null;
  player.video?.remove();
  if (player.blobURL) URL.revokeObjectURL(player.blobURL);
  player.video = null;
  player.blobURL = null;
  player.picture = undefined;
  player.sought = false;
}
export function resetPlayer(player: PlayerState): void {
  clearInterval(player.seekTimer);
  player.seekTimer = undefined;
  player.loading.reset();
  player.prepared = false;
  dropVideo(player);
  player.reason = undefined;
  player.reported = false;
  player.wantsPlay = false;
  player.autoplayed = false;
}

export const PlaybackState = { Stopped: 0, Playing: 1, Paused: 2 } as const;

export function playbackState(player: PlayerState): number {
  const { video } = player;
  if (!video || video.ended || player.sought) return PlaybackState.Stopped;
  return video.paused ? PlaybackState.Paused : PlaybackState.Playing;
}
