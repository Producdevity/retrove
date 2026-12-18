import type { FoundationHost } from "../objc/host";
import type { RunLoopModes } from "./run-loop-modes";
import type { RunLoopObservers } from "./run-loop-observers";

export interface RunLoopSourceHost extends FoundationHost {
  readonly observers: RunLoopObservers;
  readonly commonModes: RunLoopModes;

  read(address: number): number;
  callGuest(fn: number, args: number[]): Promise<number>;
  currentLoop(): number;
  /** Delivers queued thread performs and connection events; true when anything ran. */
  poll(loop: number, mode: string): Promise<boolean>;
  /** Whether queued thread performs or connection events are waiting. */
  pending(loop: number, mode: string): boolean;
  /** Whether a port keeps the loop alive in this mode. */
  hasPort(loop: number, mode: string): boolean;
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
  /** Registration key to the mode string the guest passed. */
  readonly registrations: Map<string, number>;
}
export interface LoopState {
  stopped: boolean;
  woken: boolean;
}
export interface Run {
  readonly loop: number;
  readonly mode: string;
  readonly deadline: number;
  readonly once: boolean;
  resuming: boolean;
}
