import type { GuestMemory } from "../../memory/guest-memory";
import type { FoundationHost, HostResult } from "../objc/host";

export interface SelectorCall {
  readonly target: number;
  readonly name: string;
  readonly arg: number;
  readonly at: number;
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
  /** The run loop of `thread`, or of the current thread. */
  readonly runLoop: (thread?: number) => number;
}
