import type { GuestArguments } from "../../ios/objc/host";
import type { ExtendedRegistry } from "../files/client-format";
import type { AudioFileIO } from "../files/source";
import type { AudioFileRecord } from "../files/types";
import type { QueueRegistry } from "../queue/audio-queue";
import type { AudioRuntime } from "../units/audio-state";

/** What the AudioToolbox functions whose code loads on demand need from the rest of the runtime. */
export interface ToolboxHost {
  readonly runtime: AudioRuntime;
  readonly queues: QueueRegistry;
  /** Open AudioFileIDs. */
  readonly files: ReadonlyMap<number, AudioFileRecord>;
  readonly extended: ExtendedRegistry;
  readonly io: AudioFileIO;
  /** Calls a function the guest could import, by its symbol. */
  call(name: string, ...args: number[]): Promise<number>;
  /** The address of an exported constant. */
  data(name: string): number;
  /** An address at which the guest finds `run` as a function. */
  gate(name: string, run: (args: GuestArguments) => unknown): number;
  /** The text of a CFString. */
  text(string: number): string;
  warn(message: string): void;
}
export type ToolboxFunction = (args: GuestArguments) => ToolboxResult | Promise<ToolboxResult>;
/** Doubles and other 64-bit results are their bits. */
export type ToolboxResult = number | bigint;
export type ToolboxFunctions = Record<string, ToolboxFunction>;
