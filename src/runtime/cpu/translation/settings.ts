import { DEFAULT_RECLAIM_TUNING, parseReclaimTuning, type ReclaimTuning } from "./reclaim-tuning";

const TRANSLATION_KEY = "retrove.translation";
/** Translation is on unless a tester turns it off for this browser (`retrove.translation=off`). */
export function translationEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(TRANSLATION_KEY) !== "off";
  } catch {
    return true;
  }
}
const WORKER_KEY = "retrove.translationWorker";
/** Translation runs on a worker unless a tester keeps it on the main thread (`retrove.translationWorker=off`). */
export function translationWorkerEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(WORKER_KEY) !== "off";
  } catch {
    return true;
  }
}
const CACHE_KEY = "retrove.translationCache";
/** Translated modules and profiles are kept between launches unless a tester turns that off (`retrove.translationCache=off`). */
export function translationCacheEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(CACHE_KEY) !== "off";
  } catch {
    return true;
  }
}
const AHEAD_KEY = "retrove.translationAhead";
/** Ahead-of-time chunks are used unless a tester turns them off (`retrove.translationAhead=off`). */
export function translationAheadEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(AHEAD_KEY) !== "off";
  } catch {
    return true;
  }
}
const FAULT_CHECKS_KEY = "retrove.faultChecks";
/** A tester's choice for every app (`retrove.faultChecks=on` or `off`); see `FaultChecks`. */
export function faultChecksSetting(): boolean | undefined {
  try {
    const setting = globalThis.localStorage?.getItem(FAULT_CHECKS_KEY);
    return setting === "on" || (setting === "off" ? false : undefined);
  } catch {
    return undefined;
  }
}
const CPU_KEY = "retrove.cpu";
/** Guests run on translated code alone unless a tester picks Unicorn (`retrove.cpu=unicorn`). */
export function ownCpuEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(CPU_KEY) !== "unicorn";
  } catch {
    return true;
  }
}
/** Records the tester's choice; the next launch uses it. */
export function setOwnCpuEnabled(enabled: boolean): void {
  if (enabled) globalThis.localStorage?.removeItem(CPU_KEY);
  else globalThis.localStorage?.setItem(CPU_KEY, "unicorn");
}
const SHARED_MEMORY_KEY = "retrove.sharedMemory";
/**
 * Guest memory is shared only when a tester opts in (`retrove.sharedMemory=on`): until guest threads
 * run on workers, a shared arena costs atomic code paths and an up-front reservation for nothing.
 */
export function sharedMemoryEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(SHARED_MEMORY_KEY) === "on";
  } catch {
    return false;
  }
}
const WORKER_THREADS_KEY = "retrove.workerThreads";
/** Records the tester's choice for both settings worker threads need; the next launch uses it. */
export function setWorkerThreadsEnabled(enabled: boolean): void {
  for (const key of [WORKER_THREADS_KEY, SHARED_MEMORY_KEY])
    if (enabled) globalThis.localStorage?.setItem(key, "on");
    else globalThis.localStorage?.removeItem(key);
}
/**
 * Guest threads may run on execution workers only when a tester opts in (`retrove.workerThreads=on`);
 * they also need shared guest memory (`retrove.sharedMemory=on` on a cross-origin isolated page).
 */
export function workerThreadsEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(WORKER_THREADS_KEY) === "on";
  } catch {
    return false;
  }
}
const WORKER_TRANSLATION_KEY = "retrove.workerTranslation";
/**
 * Execution workers translate and compile the code they ask for, in parallel, unless a tester keeps
 * that on the main thread (`retrove.workerTranslation=off`).
 */
export function workerTranslationEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(WORKER_TRANSLATION_KEY) !== "off";
  } catch {
    return true;
  }
}
const CODE_RECLAIM_KEY = "retrove.codeReclaim";
/**
 * Past the code budget, the code that ran longest ago is dropped instead of all of it, unless a
 * tester keeps the full flush (`retrove.codeReclaim=off`).
 */
export function codeReclaimEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(CODE_RECLAIM_KEY) !== "off";
  } catch {
    return true;
  }
}
const CODE_RECLAIM_TUNING_KEY = "retrove.codeReclaimTuning";
/**
 * How reclaiming spreads its work, from `retrove.codeReclaimTuning`: spread over frames unless it
 * says `once`; pairs such as `frameMs=4` change either; see `ReclaimTuning`.
 */
export function codeReclaimTuning(): ReclaimTuning {
  try {
    return parseReclaimTuning(globalThis.localStorage?.getItem(CODE_RECLAIM_TUNING_KEY));
  } catch {
    return DEFAULT_RECLAIM_TUNING;
  }
}
/** The tuning to reclaim with, or undefined to flush (`retrove.codeReclaim=off`). */
export const codeReclaim = (): ReclaimTuning | undefined =>
  codeReclaimEnabled() ? codeReclaimTuning() : undefined;
