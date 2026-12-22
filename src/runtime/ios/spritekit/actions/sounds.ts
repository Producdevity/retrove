import { doubleFromBigInt } from "../../abi/scalars";
import type { SkHost } from "../host";

const PLAYER = "AVAudioPlayer";

/** Plays sound files from the app bundle, reusing a file's player once it has finished. */
export class Sounds {
  readonly #players = new Map<string, number[]>();
  constructor(private readonly host: SkHost) {}

  /** Starts the sound and resolves with its length in seconds. */
  async play(file: string): Promise<number> {
    const { host } = this;
    const player = await this.#idlePlayer(file);
    await host.send(player, "play");
    const length = await host.send(player, "duration");
    return typeof length === "bigint" ? doubleFromBigInt(length) : 0;
  }
  async #idlePlayer(file: string): Promise<number> {
    const { host } = this;
    let players = this.#players.get(file);
    if (!players) this.#players.set(file, (players = []));
    for (const player of players) if (!(await host.object(player, "isPlaying"))) return player;
    const created = await this.#create(file);
    players.push(created);
    return created;
  }
  async #create(file: string): Promise<number> {
    const { host } = this;
    const bundle = await host.object(host.classNamed("NSBundle"), "mainBundle");
    const path = await host.object(bundle, "pathForResource:ofType:", [host.string(file), 0]);
    if (!path) return host.invalid(`Resource ${file} can not be loaded`);
    const url = await host.object(host.classNamed("NSURL"), "fileURLWithPath:", [path]);
    const player = await host.object(
      host.alloc(host.classNamed(PLAYER)),
      "initWithContentsOfURL:error:",
      [url, 0],
    );
    return player || host.invalid(`Resource ${file} can not be loaded`);
  }
}
