import type { GuestMemory } from "../../memory/guest-memory";
import type { FoundationHost, HostResult } from "../objc/host";
import type { RunLoopModes } from "./run-loop-modes";

export interface SelectorCall {
  readonly target: number;
  readonly name: string;
  readonly arg: number;
  readonly at: number;
  /** The run loop modes the call is made in. */
  readonly modes: ReadonlySet<string>;
  readonly delayed?: boolean;
  /** Made with performSelector:target:argument:order:modes:, which has its own cancelling. */
  readonly ordered?: boolean;
  /** The run loop that makes the call; the main one when absent. */
  readonly loop?: number;
  done?: boolean;
}
export interface DeferredRun {
  readonly run: () => Promise<void> | void;
  readonly at: number;
  /** Made after a time, as a timer would; without it the run is a source, like a main queue block. */
  readonly delayed?: boolean;
}
export type QueuedCall = SelectorCall | DeferredRun;
export interface RunLoopHost {
  readonly cpu: GuestMemory;
  readonly hostClass: FoundationHost["hostClass"];
  readonly method: FoundationHost["method"];
  readonly names: ReadonlyMap<string, number>;
  readonly alloc: FoundationHost["alloc"];
  readonly autorelease: FoundationHost["autorelease"];
  readonly retain: FoundationHost["retain"];
  readonly release: FoundationHost["release"];
  readonly destroy: FoundationHost["destroy"];
  readonly send: (self: number, selector: string, args?: number[]) => Promise<HostResult>;
  readonly threads: { readonly funcs: { readonly _pthread_self: () => number } } | undefined;
  readonly read: (address: number) => number;
  readonly callGuest: (target: number, args: number[]) => Promise<number>;
  readonly getDispatch: () => {
    copy(block: number): Promise<number>;
    release(block: number): Promise<void>;
  };
  readonly withAnimation: (
    seconds: number,
    delay: number,
    options: number,
    body: () => Promise<unknown>,
  ) => Promise<unknown>;
  readonly threadIdentity: (thread: number) => number;
  readonly commonModes: RunLoopModes;
  readonly text: FoundationHost["text"];
  /** The strings of an NSArray; none for nil. */
  readonly modeNames: (array: number) => string[];
  /** The run loop of `thread`, or of the current thread. */
  readonly runLoop: (thread?: number) => number;
}
