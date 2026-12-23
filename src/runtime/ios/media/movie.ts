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

async function deliver(context: MovieContext, self: number, player: PlayerState): Promise<void> {
  const { host, players } = context;
  for (const notification of player.loading.take()) {
    if (players.get(self) !== player) break;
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
  const tasks: (() => Promise<void>)[] = [];
  let delivering = false;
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
    later: (task) => void tasks.push(task),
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
    delivering = true;
    try {
      for (const task of tasks.splice(0)) await task();
      for (const [self, player] of players) await deliver(context, self, player);
    } finally {
      delivering = false;
    }
  };
  return {
    videoForView: (view: unknown) =>
      [...players.values()].find((player) => player.view === view && !player.sought)?.video,
    pump: () => (delivering || !(players.size + tasks.length) ? undefined : deliverAll()),
    close(): void {
      for (const player of players.values()) resetPlayer(player);
      players.clear();
    },
  };
}
