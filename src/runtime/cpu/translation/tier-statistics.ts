import type { CodeEvent } from "./code-events";

const ERROR_TEXT = 400;
export interface TierStatistics {
  translatedFunctions: number;
  pendingFunctions: number;
  batches: number;
  /** Batches built from the profile of earlier launches. */
  replayModules: number;
  /** Modules the worker reused from earlier launches instead of translating. */
  cachedModules: number;
  translateMs: number;
  compileMs: number;
  /** Bytes of all modules so far, without the freed ones of `BlockRests`, which can be many. */
  wasmBytes: number;
  foreignPages: number;
  unsupported: number;
  invalidations: number;
  retranslations: number;
  /** Times every module was dropped because live code passed its budget. */
  flushes: number;
  /** Functions dropped by flushes, those translated again later, and milliseconds doing so. */
  flushedFunctions: number;
  refetchedFunctions: number;
  refetchMs: number;
  /** Times the modules that ran longest ago were dropped instead of all; modules dropped so; armed modules that ran again. */
  reclaims: number;
  reclaimedModules: number;
  rearmedModules: number;
  longestReclaimMs: number;
  /** Modules dropped because newer code replaced all of theirs. */
  supersededModules: number;
  /** The latest rounds of arming, spells of dropping and flushes, with what followed each. */
  codeEvents: CodeEvent[];
  /** How reclaiming spreads its work, as `retrove.codeReclaimTuning` spells it. */
  reclaimTuning: string;
  /** Modules compiled for execution workers without an instance on the main thread. */
  deferredModules: number;
  /** Deferred modules the main thread later instantiated because it entered their code. */
  materializedModules: number;
  /** Modules an execution worker translated and compiled for code it asked for, and its milliseconds doing so. */
  workerModules: number;
  workerTranslateMs: number;
  /** Ahead-of-time chunks of the executable, and how many are in the module cache. */
  aotChunks: number;
  aotPrepared: number;
  /** Times translated code reached the call depth limit and continued from the runner. */
  stackUnwinds: number;
  errors: number;
  lastError: string;
  translator: string;
}
export function emptyStatistics(): TierStatistics {
  return {
    translatedFunctions: 0,
    pendingFunctions: 0,
    batches: 0,
    replayModules: 0,
    cachedModules: 0,
    translateMs: 0,
    compileMs: 0,
    wasmBytes: 0,
    foreignPages: 0,
    unsupported: 0,
    invalidations: 0,
    retranslations: 0,
    flushes: 0,
    flushedFunctions: 0,
    refetchedFunctions: 0,
    refetchMs: 0,
    reclaims: 0,
    reclaimedModules: 0,
    rearmedModules: 0,
    longestReclaimMs: 0,
    supersededModules: 0,
    codeEvents: [],
    reclaimTuning: "",
    deferredModules: 0,
    materializedModules: 0,
    workerModules: 0,
    workerTranslateMs: 0,
    aotChunks: 0,
    aotPrepared: 0,
    stackUnwinds: 0,
    errors: 0,
    lastError: "",
    translator: "",
  };
}
export function recordError(statistics: TierStatistics, error: unknown): void {
  statistics.errors++;
  statistics.lastError = String(error instanceof Error ? error.stack : error).slice(0, ERROR_TEXT);
}
