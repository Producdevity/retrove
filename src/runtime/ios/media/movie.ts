import { MovieNotification, MovieUserInfo } from "./movie-playback";
import { installMovieAccessors } from "./movie-accessors";
import { MOVIE_CLASS, newPlayer, playbackState, resetPlayer } from "./movie-state";
import { postMovie } from "./movie-notices";
import { installMovieThumbnails } from "./movie-thumbnails";
import type {
  MovieContext,
  MovieHost,
  MovieMethod,
  MovieStructure,
  PlayerState,
} from "./movie-state";
import { installPlayerMethods } from "./movie-methods";
import { installMovieExtras } from "./movie-extras";

// MPMoviePlayerController delivers notifications from the guest main thread.

/** Whether there is something new to tell about a player. */
const changed = (player: PlayerState): boolean =>
  player.loading.changed ||
  playbackState(player) !== player.lastState ||
  (player.reason !== undefined && !player.reported);

/** Each piece of news is taken before it is told, as an observer may run the loop again. */
async function deliver(context: MovieContext, self: number, player: PlayerState): Promise<void> {
  const { host, players } = context;
  while (players.get(self) === player) {
    const notification = player.loading.take();
    if (!notification) break;
    await postMovie(host, notification, self);
  }
  const playing = playbackState(player);
  if (players.get(self) === player && playing !== player.lastState) {
    player.lastState = playing;
    await postMovie(host, MovieNotification.PlaybackStateChanged, self);
  }
  if (players.get(self) !== player || player.reason === undefined || player.reported) return;
  player.reported = true;
  const reason = await host.send(host.names.get("NSNumber"), "numberWithInt:", [player.reason]);
  await postMovie(host, MovieNotification.PlaybackFinished, self, {
    [MovieUserInfo.FinishReason]: reason,
  });
}

export function moviePlayers(host: MovieHost) {
  host.hostClass(MOVIE_CLASS, "NSObject");
  const players = new Map<number, PlayerState>();
  const context: MovieContext = {
    host,
    players,
    state(self) {
      let player = players.get(self);
      if (!player) {
        player = newPlayer(host);
        players.set(self, player);
      }
      return player;
    },
    setResume(player, needed) {
      player.needsResume = needed;
      host.needsMovieResume?.([...players.values()].some((entry) => entry.needsResume));
    },
  };
  const method = (selector: string, implementation: MovieMethod) =>
    host.method(MOVIE_CLASS, false, selector, implementation);
  const structure = (selector: string, implementation: MovieStructure) =>
    host.method(MOVIE_CLASS, false, selector, implementation);
  installPlayerMethods(context, method);
  installMovieAccessors(context, method);
  installMovieExtras(context, method, structure);
  installMovieThumbnails(context, method);
  method("dealloc", async (self) => {
    const player = players.get(self);
    if (player) {
      resetPlayer(player);
      players.delete(self);
      await host.release(player.url);
      await host.release(player.view);
      await host.release(player.background);
    }
    host.destroy(self);
  });
  const deliverAll = async (): Promise<void> => {
    for (const [self, player] of players) await deliver(context, self, player);
  };
  return {
    videoForView: (view: unknown) =>
      [...players.values()].find((player) => player.view === view && !player.sought)?.video,
    ready(): boolean {
      for (const player of players.values()) if (changed(player)) return true;
      return false;
    },
    pump(): Promise<void> | undefined {
      return this.ready() ? deliverAll() : undefined;
    },
    close(): void {
      for (const player of players.values()) resetPlayer(player);
      players.clear();
    },
  };
}
