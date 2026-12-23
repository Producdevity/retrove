import type { FoundationHost } from "../objc/host";
import type { RunLoopModes } from "./run-loop-modes";

export interface RunLoopSourceHost extends FoundationHost {
  readonly commonModes: RunLoopModes;
  read(address: number): number;
  callGuest(fn: number, args: number[]): Promise<number>;
}
export interface Source {
  readonly order: number;
  /** The context words, with the retained info. */
  readonly context: readonly number[];
  readonly info: number;
  readonly release: number;
  readonly schedule: number;
  readonly cancel: number;
  readonly perform: number;
  /** Host-owned sources run JavaScript instead of a guest callback. */
  readonly run?: () => Promise<void>;
  signaled: boolean;
  valid: boolean;
  /** Whether the run loops hold a reference to it. */
  held: boolean;
  /** Registration key to the mode string the guest passed. */
  readonly registrations: Map<string, number>;
}
