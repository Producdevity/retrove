import type { StateLayout } from "./layout";

export interface FunctionRange {
  readonly start: number;
  readonly end: number;
}

export interface TranslationInput {
  readonly functions: readonly FunctionRange[];
  readonly readWord: (address: number) => number | undefined;
  readonly isCode: (address: number) => boolean;
  readonly entries: readonly number[];
  readonly stopPC: number;
  readonly layout: StateLayout;
  /** Returns the host address of a label table with one i32 per instruction slot of `range`. */
  readonly labelAddress: (range: FunctionRange) => number;
  /** Records the PC and address of every memory access (slow; for locating faults). */
  readonly debug?: boolean;
  /** Code runs on a shared memory: exclusives and barriers become Wasm atomics. */
  readonly shared?: boolean;
  /** False for engines without WebAssembly SIMD: NEON becomes integer code. */
  readonly simd?: boolean;
  /** Accesses to addresses that are never mapped stop the CPU; see `FaultChecks`. */
  readonly faults?: boolean;
  /** The IT state its only function starts in; see `guest-it.ts`. */
  readonly it?: number | undefined;
}

export interface TranslatedFunction extends FunctionRange {
  readonly exportName: string;
  readonly labelAddress: number;
  readonly labels: Int32Array;
  /** Addresses of the instructions it leaves at because they are not translated. */
  readonly exits: readonly number[];
}

export interface TranslationStatistics {
  readonly functions: number;
  readonly instructions: number;
  readonly reachable: number;
  readonly blocks: number;
  readonly unsupported: number;
  readonly unsupportedExecutable: readonly number[];
}

export interface Translation {
  readonly wasm: Uint8Array<ArrayBuffer>;
  readonly functions: readonly TranslatedFunction[];
  readonly statistics: TranslationStatistics;
}
