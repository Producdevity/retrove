import type { FoundationHost } from "../objc/host";
import type { LoadEvent, Post, Transfer } from "./url-protocol/events";

export interface ConnectionHost extends Pick<
  FoundationHost,
  "method" | "alloc" | "destroy" | "autorelease" | "retain" | "release" | "text"
> {
  supported(request: number): Promise<boolean>;
  currentLoop(): number;
  /** Runs work on a later turn, away from any delegate message. */
  later(work: () => Promise<void>): void;
  /** Runs work as an operation of an NSOperationQueue. */
  perform(queue: number, work: () => Promise<void>): Promise<void>;
  open(request: number, post: Post): Promise<Transfer>;
  notify(delegate: number, selector: string, args: number[]): Promise<void>;
  /** Asks the delegate about a redirect: the request to follow, or 0. */
  redirected(
    connection: number,
    delegate: number,
    request: number,
    response: number,
  ): Promise<number>;
  challenged(connection: number, delegate: number, event: LoadEvent): Promise<void>;
}
export interface Connection {
  readonly original: number;
  request: number;
  delegate: number;
  started: boolean;
  pending: boolean;
  cancelled: boolean;
  delivering: boolean;
  held: boolean;
  schedules: Map<number, Set<string>>;
  /** Undefined until the load begins, and again when a redirect starts another. */
  transfer: Transfer | undefined;
  readonly events: LoadEvent[];
  /** The operation queue that takes the delegate messages in place of a run loop. */
  queue: number;
}
