import { download, unlessOffline } from "../frameworks/download";
import { doubleBits, doubleFromBits, floatBits, floatFromBits } from "../abi/scalars";
import { Argument, type FoundationHost, type HostResult } from "../objc/host";
import { AudioFileStatus, audioStatus } from "../../audio/files/types";
import { PlayerTransport } from "../../audio/player/transport";
import { measureLevels, SILENCE_DB, silentLevels } from "../../audio/player/meters";
import type { ChannelLevel } from "../../audio/player/meters";
import type { PlayerOutput } from "../../audio/player/output";
import type { PlayerSound } from "../../audio/player/streamed-sound";
const PLAYER_CLASS = "AVAudioPlayer";
const FINISHED_SELECTOR = "audioPlayerDidFinishPlaying:successfully:";
const ERROR_DOMAIN = "NSOSStatusErrorDomain";
interface PlayerHost extends Pick<
  FoundationHost,
  "hostClass" | "method" | "destroy" | "retain" | "release" | "write"
> {
  loadURL(url: number): Promise<Uint8Array | undefined>;
  readData(data: number): Uint8Array;
  decode(bytes: Uint8Array): Promise<{ buffer: PlayerSound; output: PlayerOutput }>;
  error(code: number, domain: string): number;
  /** An autoreleased dictionary. */
  dictionary(entries: Readonly<Record<string, number | boolean>>): number;
  send(pointer: number, selector: string, args: number[], optional?: boolean): Promise<HostResult>;
}
interface Player {
  transport: PlayerTransport;
  url: number;
  data: number;
  delegate: number;
  metering: boolean;
  levels: ChannelLevel[];
  /** The retained AVAudioSessionChannelDescription objects for the channels; one speaker has no use for them. */
  assignments: number;
}
async function initializePlayer(
  host: PlayerHost,
  players: Map<number, Player>,
  self: number,
  source: number,
  error: number,
  url: boolean,
): Promise<number> {
  if (players.has(self)) throw new Error("AVAudioPlayer cannot be initialized twice.");
  const bytes = url ? await host.loadURL(source) : source ? host.readData(source) : undefined;
  if (!bytes) {
    if (error) host.write(error, host.error(AudioFileStatus.NotFound, ERROR_DOMAIN));
    host.destroy(self);
    return 0;
  }
  let decoded: { buffer: PlayerSound; output: PlayerOutput };
  try {
    decoded = await host.decode(bytes);
  } catch (failure) {
    if (error)
      host.write(error, host.error(audioStatus(failure) ?? AudioFileStatus.Invalid, ERROR_DOMAIN));
    host.destroy(self);
    return 0;
  }
  let data = 0;
  if (!url) {
    const copied = await host.send(source, "copy", []);
    if (typeof copied !== "number") throw new Error("Expected an NSData copy.");
    data = copied;
  }
  players.set(self, {
    transport: new PlayerTransport(decoded.buffer, decoded.output),
    url: url ? host.retain(source) : 0,
    data,
    delegate: 0,
    metering: false,
    assignments: 0,
    levels: silentLevels(decoded.buffer.numberOfChannels),
  });
  return self;
}
function installPlayback(host: PlayerHost, get: (self: number) => Player): void {
  host.method(PLAYER_CLASS, false, "prepareToPlay", (self) =>
    Number(get(self).transport.prepare()),
  );
  host.method(PLAYER_CLASS, false, "play", (self) => Number(get(self).transport.play()));
  host.method(PLAYER_CLASS, false, "playAtTime:", (self, args) =>
    Number(get(self).transport.play(doubleFromBits(args(0), args(1)))),
  );
  host.method(PLAYER_CLASS, false, "pause", (self) => {
    get(self).transport.pause();
  });
  host.method(PLAYER_CLASS, false, "stop", (self) => {
    get(self).transport.stop();
  });
  host.method(PLAYER_CLASS, false, "isPlaying", (self) => Number(get(self).transport.playing));
  host.method(
    PLAYER_CLASS,
    false,
    "numberOfChannels",
    (self) => get(self).transport.buffer.numberOfChannels,
  );
  host.method(PLAYER_CLASS, false, "duration", (self) =>
    doubleBits(get(self).transport.buffer.duration),
  );
  host.method(PLAYER_CLASS, false, "currentTime", (self) =>
    doubleBits(get(self).transport.currentTime),
  );
  host.method(PLAYER_CLASS, false, "setCurrentTime:", (self, args) => {
    get(self).transport.seek(doubleFromBits(args(0), args(1)));
  });
  host.method(PLAYER_CLASS, false, "deviceCurrentTime", (self) =>
    doubleBits(get(self).transport.deviceTime),
  );
}
function installMetering(host: PlayerHost, get: (self: number) => Player): void {
  host.method(PLAYER_CLASS, false, "isMeteringEnabled", (self) => Number(get(self).metering));
  host.method(PLAYER_CLASS, false, "setMeteringEnabled:", (self, args) => {
    const player = get(self);
    player.metering = !!args(0);
    if (!player.metering) player.levels = silentLevels(player.transport.buffer.numberOfChannels);
  });
  host.method(PLAYER_CLASS, false, "updateMeters", (self) => {
    const player = get(self),
      { transport } = player;
    player.levels =
      player.metering && transport.playing
        ? measureLevels(transport.buffer, transport.currentTime, transport.volume)
        : silentLevels(transport.buffer.numberOfChannels);
  });
  for (const [selector, field] of [
    ["averagePowerForChannel:", "average"],
    ["peakPowerForChannel:", "peak"],
  ] as const)
    host.method(PLAYER_CLASS, false, selector, (self, args) =>
      floatBits(get(self).levels[args(0)]?.[field] ?? SILENCE_DB),
    );
}
/** What a player says about the format of its sound and where the channels go. */
function installFormat(host: PlayerHost, get: (self: number) => Player): void {
  host.method(PLAYER_CLASS, false, "settings", async (self) => {
    const { url, data, transport } = get(self),
      bytes = url ? await host.loadURL(url) : host.readData(data);
    return unlessOffline(
      async () => {
        const { playerSettings } = await download(
          "a part of AVFoundation",
          () => import("./player-settings"),
        );
        return host.dictionary(await playerSettings(bytes ?? new Uint8Array(), transport.buffer));
      },
      () => 0,
    );
  });
  host.method(PLAYER_CLASS, false, "channelAssignments", (self) => get(self).assignments);
  host.method(PLAYER_CLASS, false, "setChannelAssignments:", async (self, args) => {
    const player = get(self),
      old = player.assignments;
    player.assignments = args(Argument.First) ? host.retain(args(Argument.First)) : 0;
    await host.release(old);
  });
}
async function reportFinished(
  host: PlayerHost,
  players: ReadonlyMap<number, Player>,
): Promise<void> {
  for (const [self, p] of [...players])
    // Another thread may release a player while the delegate of the one before is told.
    if (players.get(self) === p && p.transport.takeCompletion() && p.delegate)
      await host.send(p.delegate, FINISHED_SELECTOR, [self, 1], true);
}
/** What the run loop and the page ask of the players. */
function playerEvents(host: PlayerHost, players: Map<number, Player>) {
  return {
    ready(): boolean {
      for (const p of players.values()) if (p.transport.completionPending) return true;
      return false;
    },
    pump(): Promise<void> | undefined {
      return this.ready() ? reportFinished(host, players) : undefined;
    },
    pending(): boolean {
      for (const p of players.values()) if (p.transport.playing) return true;
      return false;
    },
    snapshot: () => ({
      players: players.size,
      playing: [...players.values()].filter((p) => p.transport.playing).length,
    }),
    close(): void {
      for (const p of players.values()) p.transport.close();
      players.clear();
    },
  };
}
export function installAudioPlayers(host: PlayerHost) {
  const players = new Map<number, Player>();
  host.hostClass(PLAYER_CLASS, "NSObject");
  const get = (self: number): Player => {
    const p = players.get(self);
    if (!p) throw new Error("AVAudioPlayer has not been initialized with an audio file.");
    return p;
  };
  for (const url of [true, false])
    for (const hint of [false, true]) {
      const selector =
        "initWith" + (url ? "ContentsOfURL:" : "Data:") + (hint ? "fileTypeHint:" : "") + "error:";
      host.method(PLAYER_CLASS, false, selector, (self, args) =>
        initializePlayer(
          host,
          players,
          self,
          args(0),
          args(hint ? Argument.Third : Argument.Second),
          url,
        ),
      );
    }
  host.method(PLAYER_CLASS, false, "dealloc", async (self) => {
    const p = players.get(self);
    if (p) {
      p.transport.close();
      players.delete(self);
      await host.release(p.url);
      await host.release(p.data);
      await host.release(p.assignments);
    }
    host.destroy(self);
  });
  installPlayback(host, get);
  installMetering(host, get);
  installFormat(host, get);
  host.method(PLAYER_CLASS, false, "url", (self) => get(self).url);
  host.method(PLAYER_CLASS, false, "data", (self) => get(self).data);
  host.method(PLAYER_CLASS, false, "delegate", (self) => get(self).delegate);
  host.method(PLAYER_CLASS, false, "setDelegate:", (self, args) => {
    get(self).delegate = args(0);
  });
  host.method(PLAYER_CLASS, false, "numberOfLoops", (self) => get(self).transport.numberOfLoops);
  host.method(PLAYER_CLASS, false, "setNumberOfLoops:", (self, args) => {
    get(self).transport.numberOfLoops = args(0) | 0;
  });
  host.method(PLAYER_CLASS, false, "enableRate", (self) => Number(get(self).transport.enableRate));
  host.method(PLAYER_CLASS, false, "setEnableRate:", (self, args) => {
    get(self).transport.enableRate = !!args(0);
  });
  for (const property of ["volume", "pan", "rate"] as const) {
    host.method(PLAYER_CLASS, false, property, (self) => floatBits(get(self).transport[property]));
    host.method(
      PLAYER_CLASS,
      false,
      "set" + property[0]?.toUpperCase() + property.slice(1) + ":",
      (self, args) => {
        get(self).transport[property] = floatFromBits(args(0));
      },
    );
  }
  return playerEvents(host, players);
}
