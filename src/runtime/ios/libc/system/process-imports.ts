import type { GuestMemory } from "../../../memory/guest-memory";
import { Argument } from "../../objc/host";
import { osAtomicImports, spinLockTry, spinLockUnlock } from "../os-atomics";
import type { GuestArguments, HostWait } from "../../objc/host";
import type { Finalizer, SystemCpu, SystemImport } from "./types";

export function lifecycleImports(
  threadID: () => number,
  finalizers: Finalizer[],
  cpu: GuestMemory,
): Record<string, SystemImport> {
  /** _exit runs no exit handlers. */
  const immediately: SystemImport = (a) => {
    finalizers.length = 0;
    return { exit: a(0) | 0 };
  };
  const guardsInProgress = new Map<number, number>();
  return {
    ___cxa_atexit: (a) => {
      finalizers.push({ pc: a(0), arg: a(1), image: a(Argument.Third) });
      return 0;
    },
    ___cxa_guard_acquire: (a) => {
      const address = a(0),
        owner = threadID();
      if (guardsInProgress.get(address) === owner)
        throw new Error("Reentrant local static initialization");
      const poll = (): number | undefined => {
        if ((cpu.read(address, 1)[0] ?? 0) & 1) return 0;
        if (guardsInProgress.has(address)) return undefined;
        guardsInProgress.set(address, owner);
        return 1;
      };
      return poll() ?? { wait: poll };
    },
    ___cxa_guard_release: (a) => {
      cpu.write(a(0), Uint8Array.of(1));
      guardsInProgress.delete(a(0));
    },
    ___cxa_guard_abort: (a) => {
      guardsInProgress.delete(a(0));
    },
    ___stack_chk_fail: () => {
      throw new Error("Guest stack check failed");
    },
    _abort: () => {
      throw new Error("Guest called abort()");
    },
    _exit: (a) => ({ exit: a(0) | 0 }),
    __exit: immediately,
    __Exit: immediately,
  };
}

export function atomicImports(cpu: SystemCpu): Record<string, SystemImport> {
  const lock = (a: GuestArguments): number | HostWait => {
    const address = a(0),
      poll = (): number | undefined => (spinLockTry(cpu, address) ? 0 : undefined);
    return poll() ?? { wait: poll };
  };
  return {
    ...osAtomicImports(cpu),
    _OSSpinLockLock: lock,
    _OSSpinLockTry: (a) => Number(spinLockTry(cpu, a(0))),
    _OSSpinLockUnlock: (a) => {
      spinLockUnlock(cpu, a(0));
    },
  };
}
