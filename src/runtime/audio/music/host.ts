import type { GuestArguments } from "../../ios/objc/host";
import type { ToolboxFunction, ToolboxHost } from "../toolbox/host";
import type { EventIterator } from "./iterator";
import type { Player } from "./player";
import type { Sequence } from "./sequence";
import { MusicStatus } from "./status";
import type { Track } from "./track";

const FIRST_HANDLE = 0x7c10000;

/** The open objects of MusicPlayer.h by their handles. */
export class MusicObjects {
  readonly sequences = new Map<number, Sequence>();
  readonly tracks = new Map<number, Track>();
  readonly iterators = new Map<number, EventIterator>();
  readonly players = new Map<number, Player>();
  #next = FIRST_HANDLE;
  constructor(readonly host: ToolboxHost) {}

  readonly nextId = (): number => this.#next++;
}

type Run<T> = (object: T, args: GuestArguments) => number | Promise<number>;

/** Functions whose first argument is an object, which get -50 for any other value. */
export const on =
  <T>(objects: ReadonlyMap<number, T>) =>
  (run: Run<T>): ToolboxFunction =>
  (args) => {
    const object = objects.get(args(0));
    return object === undefined ? MusicStatus.Parameter : run(object, args);
  };

export const doubleBytes = (value: number): Uint8Array =>
  new Uint8Array(Float64Array.of(value).buffer);

/** Writes a function's result, unless the guest gave no address for it. */
export function give({ runtime }: ToolboxHost, output: number, bytes: Uint8Array): number {
  if (!output) return MusicStatus.Parameter;
  runtime.cpu.write(output, bytes);
  return 0;
}
