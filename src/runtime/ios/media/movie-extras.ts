import { Argument } from "../objc/host";
import { doubleBits, doubleFromBits, floatBits } from "../abi/scalars";
import { playElement } from "./movie-presentation";
import { NO_END_TIME } from "./movie-state";
import type { MovieContext, MovieMethod, MovieStructure, PlayerState } from "./movie-state";

/** MPMovieMediaTypeMask. */
const MediaType = { Video: 1, Audio: 2 } as const;
/** HTMLMediaElement.HAVE_CURRENT_DATA: a frame is decoded for the current position. */
const HAVE_CURRENT_DATA = 2;
const SEEK_RATE = 2;
const SEEK_STEP_SECONDS = 0.5;
const SEEK_INTERVAL_MS = 250;
const WORD_BYTES = 4;
const UIVIEW = "UIView";

/** The parts of a video element the readings use. */
export interface VideoReadings {
  readonly videoWidth: number;
  readonly readyState: number;
  readonly buffered: { readonly length: number; end(index: number): number };
}
type EndState = Pick<PlayerState, "endTime" | "repeat" | "initialTime" | "playback">;
type Installer = (selector: string, implementation: MovieMethod) => void;
type StructureInstaller = (selector: string, implementation: MovieStructure) => void;

/** Whether playback crossed endPlaybackTime; a repeating movie rewinds instead. */
export function passedEnd(player: EndState, video: { currentTime: number }): boolean {
  if (player.endTime < 0 || video.currentTime < player.endTime) return false;
  if (player.repeat) {
    video.currentTime = player.initialTime;
    return false;
  }
  player.playback?.pause();
  return true;
}

function hasAudio(video: VideoReadings): boolean {
  const tracks: unknown = Reflect.get(video, "audioTracks");
  if (typeof tracks !== "object" || tracks === null || !("length" in tracks)) return true;
  return typeof tracks.length === "number" && tracks.length > 0;
}

export function mediaTypes(video: VideoReadings | null): number {
  if (!video || video.readyState === 0) return 0;
  return (video.videoWidth > 0 ? MediaType.Video : 0) | (hasAudio(video) ? MediaType.Audio : 0);
}

export function playable(video: VideoReadings | null): number {
  if (!video || !video.buffered.length) return 0;
  return video.buffered.end(video.buffered.length - 1);
}

function installReadings(
  context: MovieContext,
  method: Installer,
  structure: StructureInstaller,
): void {
  const { host } = context;
  structure(
    "naturalSize",
    Object.assign(
      (self: number, _args: unknown, destination: number) => {
        const size = context.state(self).picture?.size;
        host.write(destination, floatBits(size?.width ?? 0));
        host.write(destination + WORD_BYTES, floatBits(size?.height ?? 0));
      },
      { stret: true as const },
    ),
  );
  method("playableDuration", (self) => doubleBits(playable(context.state(self).video)));
  method("readyForDisplay", (self) =>
    Number((context.state(self).video?.readyState ?? 0) >= HAVE_CURRENT_DATA),
  );
  method("movieMediaTypes", (self) => mediaTypes(context.state(self).video));
  method("endPlaybackTime", (self) => doubleBits(context.state(self).endTime));
  method("setEndPlaybackTime:", (self, args) => {
    const time = doubleFromBits(args(Argument.First), args(Argument.Second));
    context.state(self).endTime = Number.isFinite(time) ? time : NO_END_TIME;
  });
  method("allowsAirPlay", (self) => Number(context.state(self).allowsAirPlay));
  method("setAllowsAirPlay:", (self, args) => {
    context.state(self).allowsAirPlay = args(Argument.First) !== 0;
  });
  method("isAirPlayVideoActive", () => 0);
  for (const kind of ["access", "error"] as const)
    method(`${kind}Log`, (self) => {
      const { video, blobURL } = context.state(self);
      return video?.currentSrc && !blobURL ? (host.media?.log(kind, video) ?? 0) : 0;
    });
  method("timedMetadata", (self) => {
    const { video, blobURL } = context.state(self);
    return video?.currentSrc && !blobURL ? (host.media?.metadata(video) ?? 0) : 0;
  });
}

function stopSeeking(player: PlayerState): void {
  clearInterval(player.seekTimer);
  player.seekTimer = undefined;
  if (player.video) player.video.playbackRate = player.rate;
}

function installSeeking(context: MovieContext, method: Installer): void {
  method("beginSeekingForward", (self) => {
    const player = context.state(self);
    stopSeeking(player);
    if (!player.video) return;
    player.video.playbackRate = SEEK_RATE;
    playElement(player);
  });
  method("beginSeekingBackward", (self) => {
    const player = context.state(self);
    stopSeeking(player);
    const { video } = player;
    if (!video) return;
    player.seekTimer = setInterval(() => {
      video.currentTime = Math.max(0, video.currentTime - SEEK_STEP_SECONDS);
      if (!video.currentTime) stopSeeking(player);
    }, SEEK_INTERVAL_MS);
  });
  method("endSeeking", (self) => stopSeeking(context.state(self)));
}

function installBackground(context: MovieContext, method: Installer): void {
  const { host } = context;
  method("backgroundView", async (self) => {
    const player = context.state(self);
    if (!player.background) {
      const view = await host.send(host.names.get(UIVIEW), "new");
      if (typeof view !== "number") throw Error("UIView new returned no view");
      player.background = view;
      await host.send(player.view, "insertSubview:atIndex:", [view, 0]);
    }
    return player.background;
  });
}

/** MPMoviePlayerController properties beyond loading, playback and presentation. */
export function installMovieExtras(
  context: MovieContext,
  method: Installer,
  structure: StructureInstaller,
): void {
  installReadings(context, method, structure);
  installSeeking(context, method);
  installBackground(context, method);
}
