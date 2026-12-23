import type { AudioThread, AudioWork } from "../audio-threads";
import type { ToolboxFunctions } from "../toolbox/host";
import type { GuestArguments } from "../../ios/objc/host";
import { f64, u64 } from "../../ios/libc/float-words";
import { u32 } from "../files/audio-file-format";
import { doubleBytes, give, on, type MusicObjects } from "./host";
import { Player } from "./player";
import { MusicStatus } from "./status";

const CONVERTED = 3;
/** How often the players look for events that are due. */
const TICK_MS = 5;

/** Plays the events of all players as their time comes, on a thread that their callbacks run on too. */
function advancing(players: ReadonlyMap<number, Player>): AudioWork {
  let next = 0;
  return {
    ready: () => performance.now() >= next && [...players.values()].some(({ playing }) => playing),
    until: () => ([...players.values()].some(({ playing }) => playing) ? next : Infinity),
    async run() {
      next = performance.now() + TICK_MS;
      for (const player of players.values()) await player.advance();
    },
  };
}
export function playerFunctions(objects: MusicObjects): ToolboxFunctions {
  const { host, players, sequences } = objects,
    onPlayer = on(players);
  const work = advancing(players);
  let thread: AudioThread | undefined;
  const playing = (run: (player: Player, args: GuestArguments) => number) =>
    onPlayer((player, args) =>
      player.playing ? run(player, args) : MusicStatus.InvalidPlayerState,
    );
  return {
    _NewMusicPlayer: (args) => {
      if (!args(0)) return MusicStatus.Parameter;
      thread ??= host.runtime.threads.start(work);
      if (!thread) return MusicStatus.Memory;
      const id = objects.nextId();
      players.set(id, new Player(host));
      return give(host, args(0), u32(id));
    },
    _DisposeMusicPlayer: onPlayer(async (player, args) => {
      players.delete(args(0));
      if (!players.size) {
        thread?.end();
        thread = undefined;
      }
      await player.stop();
      return 0;
    }),
    _MusicPlayerSetSequence: onPlayer((player, args) => {
      const sequence = sequences.get(args(1));
      if (args(1) && !sequence) return MusicStatus.Parameter;
      if (player.playing) return MusicStatus.InvalidPlayerState;
      player.setSequence(sequence);
      return 0;
    }),
    _MusicPlayerGetSequence: onPlayer((player, args) =>
      player.sequence ? give(host, args(1), u32(player.sequence.id)) : MusicStatus.NoSequence,
    ),
    _MusicPlayerSetTime: onPlayer((player, args) => {
      const beats = f64(args, 1);
      if (!(beats >= 0)) return MusicStatus.Parameter;
      player.setBeats(beats);
      return 0;
    }),
    _MusicPlayerGetTime: onPlayer((player, args) => give(host, args(1), doubleBytes(player.beats))),
    _MusicPlayerGetHostTimeForBeats: playing((player, args) => {
      const time = Math.max(0, Math.round(player.hostTimeAt(f64(args, 1))));
      return give(host, args(CONVERTED), new Uint8Array(BigUint64Array.of(BigInt(time)).buffer));
    }),
    _MusicPlayerGetBeatsForHostTime: playing((player, args) =>
      give(host, args(CONVERTED), doubleBytes(player.beatsAt(Number(u64(args, 1))))),
    ),
    // There is nothing to load before a start, which only needs a sequence.
    _MusicPlayerPreroll: onPlayer((player) => (player.sequence ? 0 : MusicStatus.NoSequence)),
    _MusicPlayerStart: onPlayer((player) => player.start()),
    _MusicPlayerStop: onPlayer(async (player) => {
      if (!player.playing) return MusicStatus.InvalidPlayerState;
      await player.stop();
      return 0;
    }),
    _MusicPlayerIsPlaying: onPlayer((player, args) =>
      give(host, args(1), Uint8Array.of(Number(player.playing))),
    ),
    _MusicPlayerSetPlayRateScalar: onPlayer((player, args) => {
      const rate = f64(args, 1);
      if (!(rate > 0) || !Number.isFinite(rate)) return MusicStatus.Parameter;
      player.setRate(rate);
      return 0;
    }),
    _MusicPlayerGetPlayRateScalar: onPlayer((player, args) =>
      give(host, args(1), doubleBytes(player.rate)),
    ),
  };
}
