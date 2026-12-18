import type { AtomicGuestMemory } from "../../memory/guest-atomics";
import { osAtomicImports, spinLockTry, spinLockUnlock } from "../../ios/libc/os-atomics";
import { Forward, type LocalImport } from "./local-import-types";

const unmapped: AtomicGuestMemory = {
  read: () => {
    throw new Error("No guest memory");
  },
  write: () => {
    throw new Error("No guest memory");
  },
};
const SPIN_NAMES = ["_OSSpinLockLock", "_OSSpinLockTry", "_OSSpinLockUnlock"] as const;
export const ATOMIC_NAMES: readonly string[] = [
  ...Object.keys(osAtomicImports(unmapped)),
  ...SPIN_NAMES,
];

/**
 * OSAtomic functions over the shared guest memory: the same code the main thread runs, atomic
 * against translated code on every thread. A contended spinlock parks on the main thread.
 */
export function atomicImports(memory: AtomicGuestMemory): Record<string, LocalImport> {
  return {
    ...osAtomicImports(memory),
    _OSSpinLockLock: (a) => (spinLockTry(memory, a(0)) ? 0 : Forward),
    _OSSpinLockTry: (a) => Number(spinLockTry(memory, a(0))),
    _OSSpinLockUnlock: (a) => {
      spinLockUnlock(memory, a(0));
      return undefined;
    },
  };
}
