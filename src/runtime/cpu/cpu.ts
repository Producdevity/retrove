import { ExecutionBudget } from "./execution-budget";
import type { RunResult } from "./own/own-cpu";
import type { TrapHandler } from "./own/traps";
import { ownCpuObject } from "./own/own-cpu-object";
import { TciTierLimit, type TciTierStatistics } from "./tci/tier";
import { loadTranslationProfile, saveTranslationProfile } from "./translation/profile-storage";
import { translationCacheEnabled, translationEnabled } from "./translation/settings";
import type { HostHandler } from "./translation/host-calls";
import type { TierStatistics } from "./translation/tier-statistics";
import { loadUnicorn } from "./unicorn/module";
import { openUnicorn } from "./unicorn/setup";
import { UnicornCpu } from "./unicorn/unicorn-cpu";
import { unicornCpuObject } from "./unicorn/unicorn-cpu-object";
import type { WorkerThreads } from "./worker/worker-host";
import { deviceBudget } from "../memory/device-budget";

export interface GuestCPU {
  readonly compiler: TciTierStatistics | undefined;
  readonly translation: TierStatistics | undefined;
  readonly budget: ExecutionBudget;
  /** "translated" on the own CPU; absent on Unicorn. */
  readonly method?: string;
  readonly mappedBytes: number;
  readonly executedMilliseconds: number;
  readonly interpretedMilliseconds: number;
  cpsr: number;
  /** Guest threads on execution workers; only the own CPU over shared memory has them. */
  readonly workers?: WorkerThreads | undefined;
  /** Host imports translated code runs in place; only the own CPU takes one. */
  hostHandler?: HostHandler | undefined;
  /** Makes the running slice end at its next loop head or function entry; only the own CPU does. */
  endSlice?(): void;
  set threadPointer(address: number);
  map(address: number, size: number, permissions?: number): void;
  unmap(address: number, size: number): void;
  protect(address: number, size: number, permissions: number): void;
  write(address: number, bytes: Uint8Array): void;
  read(address: number, size: number): Uint8Array;
  read32(address: number): number;
  /** The own CPU's guest memory is a shared WebAssembly.Memory. */
  readonly sharedMemory?: boolean;
  /** Atomic guest words (see guest-atomics.ts); absent on CPUs that run one thread at a time. */
  compareExchange32?(address: number, expected: number, replacement: number): number;
  add32?(address: number, delta: number): number;
  store32?(address: number, value: number): void;
  compareExchange64?(address: number, expected: bigint, replacement: bigint): bigint;
  getReg(index: number): number;
  setReg(index: number, value: number): void;
  /** D0 to D31 as words, then the FPSCR. */
  readVfp(): Uint32Array;
  writeVfp(words: Uint32Array): void;
  run(
    address: number,
    /** `translatingMs`: see `OwnCpu.run`; engines that translate in the background ignore it. */
    options?: { until?: number; count?: number; translatingMs?: number },
  ): RunResult;
  /** Handlers receive the CPU object the runtime holds. */
  trap(address: number, handler: TrapHandler): () => void;
  trapRange(first: number, last: number, handler: TrapHandler): () => void;
  /** Forgets the IT block the stopped code is in, for a function that starts in its registers. */
  leaveBlock(): void;
  saveState(): unknown;
  restoreState(state: unknown): void;
  freeState(state: unknown): void;
  close(): void;
}
export type CpuKind = "unicorn" | "own";
export interface CpuOptions {
  readonly budget?: ExecutionBudget;
  readonly compilationThreshold?: number;
  readonly translation?: boolean;
  readonly translationProfile?: string | undefined;
  readonly cpu?: CpuKind;
  /** Stops at accesses near zero and past the address span, which otherwise read zeros. */
  readonly faults?: boolean;
}

export async function createCPU({
  budget = ExecutionBudget.Instructions,
  compilationThreshold = TciTierLimit.Threshold,
  translation = translationEnabled() && deviceBudget().translation,
  translationProfile,
  cpu: kind = "unicorn",
  faults = false,
}: CpuOptions = {}): Promise<GuestCPU> {
  if (!Object.values(ExecutionBudget).includes(budget))
    throw new TypeError("Unknown CPU execution budget.");
  // The own CPU needs the translated tier's arena; without it Unicorn runs the guest.
  if (kind === "own" && translation) {
    const key = translationCacheEnabled() ? translationProfile : undefined;
    return ownCpuObject(budget, {
      profile: key ? await loadTranslationProfile(key) : undefined,
      cache: key,
      faults,
      codeBudget: deviceBudget().codeBytes,
      onProfile: key ? (p) => saveTranslationProfile(key, p) : undefined,
    });
  }
  const profileKey = translation && translationCacheEnabled() ? translationProfile : undefined;
  const profile = profileKey ? await loadTranslationProfile(profileKey) : undefined;
  const parts = openUnicorn(await loadUnicorn(), {
    budget,
    compilationThreshold,
    translation,
    faults,
    profile,
    profileKey,
  });
  return unicornCpuObject(new UnicornCpu(budget, parts));
}
