import type { GraphicsLinkStatistics } from "../../graphics/remote/graphics-link";
import type { HeapReserve } from "./heap-cache";
import type { RemoteThread } from "./remote-thread";

const US_PER_MS = 1000;

export interface WorkerThreadStatistics {
  readonly threads: number;
  readonly hostCalls: number;
  readonly roundTripMs: number;
  readonly meanRoundTripUs: number;
  readonly maxRoundTripMs: number;
  readonly hostMs: number;
  readonly codeRequests: number;
  /** Code requests for code the main thread had already compiled: no translation was needed. */
  readonly compiledCodeRequests: number;
  /** Code requests that retranslated a function (fallback retries and unlabelled entries). */
  readonly retranslationCodeRequests: number;
  /** Worker milliseconds spent running translated code. */
  readonly executeMs: number;
  /** Imports workers answered themselves. */
  readonly localCalls: number;
  /** Small allocations a worker's heap cache could not answer, which went to the main thread. */
  readonly heapMisses: number;
  /** Guest thread ids running on the worker that owns the WebGL context. */
  readonly graphicsThreads: readonly number[];
  readonly graphics?: GraphicsLinkStatistics;
}
export type Totals = {
  -readonly [K in Exclude<keyof WorkerThreadStatistics, "graphics" | "graphicsThreads">]: number;
};

export function emptyTotals(): Totals {
  return {
    threads: 0,
    hostCalls: 0,
    roundTripMs: 0,
    meanRoundTripUs: 0,
    maxRoundTripMs: 0,
    hostMs: 0,
    codeRequests: 0,
    compiledCodeRequests: 0,
    retranslationCodeRequests: 0,
    executeMs: 0,
    localCalls: 0,
    heapMisses: 0,
  };
}
/** Adds one thread's counts, and its heap cache's misses, to `totals`. */
export function addThread(
  totals: Totals,
  thread: RemoteThread,
  reserve: HeapReserve | undefined,
): void {
  const { calls, totalMs, maxMs, executeMs, localCalls } = thread.channel.statistics;
  totals.threads++;
  totals.hostCalls += calls;
  totals.roundTripMs += totalMs;
  totals.maxRoundTripMs = Math.max(totals.maxRoundTripMs, maxMs);
  totals.hostMs += thread.hostMs;
  totals.codeRequests += thread.codeRequests;
  totals.compiledCodeRequests += thread.compiledCodeRequests;
  totals.retranslationCodeRequests += thread.retranslationCodeRequests;
  totals.executeMs += executeMs;
  totals.localCalls += localCalls;
  totals.heapMisses += reserve?.misses ?? 0;
}
export const meanRoundTripUs = (totals: Totals): number =>
  totals.hostCalls ? (US_PER_MS * totals.roundTripMs) / totals.hostCalls : 0;
