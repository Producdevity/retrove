import { MOVIE_OFFSCREEN_EVENT, MOVIE_ONSCREEN_EVENT, MoviePlayback } from "./movie-playback";
import { mutedUntilTap } from "./autoplay-gate";
import { autoplay, playElement, showFullscreen } from "./movie-presentation";
import { readPicture } from "./movie-picture";
import { openMedia } from "./open-media";
import { preparedVideos } from "./prepared-videos";
import { ShownPicture } from "./shown-picture";
import { bundlePath, readVideoBlob } from "./video-source";
import {
  dropVideo,
  FINISH_ENDED,
  FINISH_ERROR,
  FINISH_USER_EXITED,
  objectFit,
} from "./movie-state";
import type { MovieContext, PlayerState } from "./movie-state";
import { postMovie } from "./movie-notices";
import { watchMetadata } from "./timed-cues";
import { passedEnd } from "./movie-extras";

const LOAD_EVENTS = ["loadedmetadata", "loadeddata", "canplay", "canplaythrough", "playing"];
const METADATA_UPDATED = "MPMoviePlayerTimedMetadataUpdatedNotification";
const METADATA_KEY = "MPMoviePlayerTimedMetadataUserInfoKey";
const STALL_EVENTS = ["waiting", "stalled"];

function createVideo(player: PlayerState, document: Document): HTMLVideoElement {
  const video = preparedVideos(document).take();
  video.preload = "auto";
  video.loop = !!player.repeat;
  video.playbackRate = player.rate;
  video.controls = false;
  video.style.objectFit = objectFit(player.scaling);
  return video;
}

function attachPlayback(
  context: MovieContext,
  player: PlayerState,
  video: HTMLVideoElement,
  path: string,
  document: Document,
): void {
  const { diagnostic } = context.host;
  const finish = (reason: number) => {
    if (player.video === video && !player.reported) player.reason = reason;
  };
  player.playback = new MoviePlayback(video, document, {
    needsResume: mutedUntilTap({
      video,
      document,
      alive: () => player.video === video,
      replay: () => player.playback?.play(),
      report: (needed) => context.setResume(player, needed),
      muted: () => diagnostic("info", "movie", "Playing muted until the next tap"),
    }),
    failed: (error) => {
      diagnostic("warn", "movie", "Movie playback failed", { path, message: String(error) });
      finish(FINISH_ERROR);
    },
  });
  const updateLoad = (waiting = false) => {
    if (player.video === video) player.loading.update(video.readyState, waiting);
  };
  for (const name of LOAD_EVENTS) video.addEventListener(name, () => updateLoad());
  for (const name of STALL_EVENTS) video.addEventListener(name, () => updateLoad(true));
  video.addEventListener("ended", () => finish(FINISH_ENDED));
  video.addEventListener("timeupdate", () => {
    if (player.video === video && passedEnd(player, video)) finish(FINISH_ENDED);
  });
  // Like the Done button of iOS movie controls: a tap on a full-screen movie with controls ends it.
  video.addEventListener("pointerdown", (event) => {
    if (player.video !== video || !player.controls || "placed" in video.dataset) return;
    event.stopPropagation();
    player.playback?.pause();
    finish(FINISH_USER_EXITED);
  });
  // A game that drops the player's view without stopping it must not keep asking for a tap.
  video.addEventListener(MOVIE_OFFSCREEN_EVENT, () => {
    if (player.video === video) player.playback?.pause();
  });
  video.addEventListener(MOVIE_ONSCREEN_EVENT, () => {
    if (player.video === video) autoplay(player);
  });
  video.addEventListener("error", () => {
    if (player.video !== video) return;
    diagnostic("warn", "movie", "Movie decode failed", { path, code: video.error?.code });
    finish(FINISH_ERROR);
  });
}

/** The address and the picture of a movie, wherever its file is. */
async function openFile({ host }: MovieContext, player: PlayerState, path: string) {
  if (host.ipa.entries?.has(path)) {
    const blob = await readVideoBlob(host.ipa, path);
    return { src: URL.createObjectURL(blob), picture: await readPicture(blob), local: true };
  }
  if (!host.media) throw Error("The app has no such movie");
  return host.media.open(player.url);
}

async function openAsset(
  context: MovieContext,
  self: number,
  video: HTMLVideoElement,
  path: string,
): Promise<void> {
  const { diagnostic, mediaHost } = context.host,
    player = context.state(self);
  try {
    const { src, picture, local } = await openFile(context, player, path);
    if (player.video !== video) {
      if (local) URL.revokeObjectURL(src);
      return;
    }
    player.sought = false;
    player.picture = new ShownPicture(video, picture);
    player.blobURL = local ? src : null;
    if (!local) watchMetadata(video, () => tellMetadata(context, self, video));
    openMedia(video, src);
    if (player.initialTime > 0) video.currentTime = player.initialTime;
    mediaHost?.append(video);
    diagnostic("info", "movie", "Opened movie", { path, local });
    if ((player.prepared && player.autoplay) || player.wantsPlay) playElement(player);
  } catch (error) {
    diagnostic("warn", "movie", "Movie asset read failed", { path, message: String(error) });
    if (player.video !== video) return;
    dropVideo(player);
    if (!player.reported) player.reason = FINISH_ERROR;
  }
}
function tellMetadata(context: MovieContext, self: number, video: HTMLVideoElement): void {
  context.host.later(async () => {
    const list = await context.host.media?.metadata(video);
    if (list && context.players.get(self)?.video === video)
      await postMovie(context.host, METADATA_UPDATED, self, { [METADATA_KEY]: list });
  });
}

export async function loadMovie(context: MovieContext, self: number): Promise<void> {
  const { host } = context,
    player = context.state(self);
  if (!player.url || player.video || player.reason !== undefined || player.reported) return;
  const path = bundlePath(host.text(await host.send(player.url, "path"))),
    { mediaHost } = host;
  if (!mediaHost) {
    player.reason = FINISH_ERROR;
    host.diagnostic("warn", "movie", "Video output unavailable", { path });
    return;
  }
  const document = mediaHost.ownerDocument;
  const video = createVideo(player, document);
  player.video = video;
  player.sought = !host.ipa.entries?.has(path);
  attachPlayback(context, player, video, path, document);
  if (player.fullscreen) showFullscreen(player);
  await openAsset(context, self, video, path);
}
