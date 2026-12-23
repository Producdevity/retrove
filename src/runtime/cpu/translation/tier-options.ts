import type { HostHeap } from "./guest-pages";
import type { ReclaimTuning } from "./reclaim-tuning";
import type { TranslationProfile } from "./translation-profile";
import type { TranslationJob } from "./translation-job";
import type { FunctionRange } from "./translation-types";

export interface TierModule extends HostHeap {
  getTciMemory(): WebAssembly.Memory;
}
/** A compiled module as installed in the main table, for other threads to instantiate again. */
export interface CompiledModule {
  readonly module: WebAssembly.Module;
  /** Host address of the module's label block. */
  readonly labels: number;
  /** Table slot of each translated function, in export order. */
  readonly slots: readonly number[];
  readonly exports: readonly string[];
}
/** Code an execution worker translates for the tier: its job, and where the result goes. */
export interface PlannedCode {
  readonly pc: number;
  /** The function the job translates; undefined for a page of code outside the executable. */
  readonly range: FunctionRange | undefined;
  /** Whether the range is a window; see `CodeWindows`. */
  readonly window: boolean;
  readonly job: TranslationJob;
  /** The tier's epoch when planned; a flush or code write since makes the plan stale. */
  readonly epoch: number;
}
/** Receives every installed module; `flush` runs before label blocks are reused. */
export interface ModuleSink {
  record(compiled: CompiledModule): void;
  flush(): void;
  /** Whether `count` slots can be retired now; not while a thread is too far behind. */
  mayRetire(count: number): boolean;
  /**
   * Asks every other thread to give up table slots that nothing leads to any more; returns a ticket
   * for `released`. Only after `mayRetire`.
   */
  retire(slots: readonly number[]): number;
  /** Whether every thread gave up the slots of `ticket` and those before it. */
  released(ticket: number): boolean;
}
export interface TierOptions {
  /** `env.host` of every translated module; see `HostCalls`. */
  readonly host?: ((pc: number) => number) | undefined;
  /** Functions translated in earlier launches; replayed in large batches when the executable is found. */
  readonly profile?: TranslationProfile | undefined;
  readonly onProfile?: ((profile: TranslationProfile) => void) | undefined;
  /** The app's key for its modules in the worker's cache; without it nothing is cached. */
  readonly cache?: string | undefined;
  /** Accesses near zero and past the address span stop the CPU instead of reading zeros. */
  readonly faults?: boolean | undefined;
  /** Live translated code before a flush; set from the device budget. */
  readonly codeBudget?: number | undefined;
  /** Past the code budget, drops the code that ran longest ago instead of all of it, spread so. */
  readonly reclaim?: ReclaimTuning | undefined;
  /** Prepares ahead-of-time chunks in the background; off for callers that never load them. */
  readonly ahead?: boolean | undefined;
  /** Keeps installed modules for execution workers; only set when guest threads may run on them. */
  readonly modules?: ModuleSink | undefined;
}

export const Alignment = { State: 64, Table: 4096, Index: 16 } as const;
export const Batch = { instructions: 60_000, functions: 400 } as const;
/** Measured on BioShock: translated modules average about 55 bytes of Wasm per ARM instruction. */
const WASM_BYTES_PER_INSTRUCTION = 55;
const REPLAY_SHARE_OF_BUDGET = 0.5;
/** Earlier launches' functions replayed at startup, kept to half the code budget so replay never flushes. */
export const replayLimits = (codeBudget: number) =>
  ({
    ...Batch,
    total: Math.floor((codeBudget * REPLAY_SHARE_OF_BUDGET) / WASM_BYTES_PER_INSTRUCTION),
  }) as const;
/** A short wait lets functions noted close together share one module. */
export const Coalesce = { Functions: 32, DelayMs: 30 } as const;
export const PROFILE_SAVE_MS = 5000;
/** The emitted code exits to this PC when it stops; it is never a valid guest instruction address. */
export const STOP_PC = 1;
