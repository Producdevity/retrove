import { write32, type GuestMemory } from "../../../memory/guest-memory";
import { Errno, type ErrnoAddress } from "../bsd-errno";
import { PAGE_BYTES } from "../darwin-memory";
import type { SystemImport } from "./types";

export interface ProtectableMemory extends GuestMemory {
  protect(address: number, size: number, permissions: number): void;
}

const PROTECTION_MASK = 7;
const Advice = { Max: 9 } as const;
const PosixAdvice = { Max: 4 } as const;
const Sync = { Async: 1, Invalidate: 2, Sync: 0x10 } as const;
const SYNC_MASK = Sync.Async | Sync.Invalidate | Sync.Sync;
const Inherit = { Max: 2 } as const;
const MINCORE_INCORE = 1;
const CacheFunction = { PrepareForExecution: 1, FlushData: 2 } as const;
const Arg = { Length: 1, Third: 2 } as const;

const pageDown = (address: number): number => address - (address % PAGE_BYTES);
const pageUp = (address: number): number => Math.ceil(address / PAGE_BYTES) * PAGE_BYTES;

/** Whether every page of the range is mapped. */
export function mapped(cpu: GuestMemory, address: number, length: number): boolean {
  const end = address + length;
  try {
    for (let page = pageDown(address); page < end; page += PAGE_BYTES)
      cpu.read(Math.max(page, address), 1);
    return true;
  } catch {
    return false;
  }
}

/**
 * Re-reads and rewrites a range: writes to executable pages drop their translated code, which
 * is what an instruction-cache invalidation must do on a translating CPU.
 */
function invalidateCode(cpu: GuestMemory, address: number, length: number): void {
  const end = address + length;
  for (let at = address; at < end; at = pageDown(at) + PAGE_BYTES) {
    const size = Math.min(end, pageDown(at) + PAGE_BYTES) - at;
    try {
      cpu.write(at, cpu.read(at, size));
    } catch {
      // Unmapped pages hold no code.
    }
  }
}

/** The page-granular memory calls that have no effect on a single flat guest address space. */
export function memoryProtectionImports(
  cpu: ProtectableMemory,
  errno: ErrnoAddress,
): Record<string, SystemImport> {
  const fail = (code: number): number => {
    write32(cpu, errno(), code);
    return -1;
  };
  const range = (a: (n: number) => number, aligned: boolean): number => {
    if (aligned && a(0) % PAGE_BYTES) return Errno.Invalid;
    return mapped(cpu, a(0), a(Arg.Length)) ? 0 : Errno.NoMemory;
  };
  const checked = (a: (n: number) => number, valid: boolean, aligned = true): number => {
    if (!valid) return fail(Errno.Invalid);
    const code = range(a, aligned);
    return code ? fail(code) : 0;
  };
  return {
    _mprotect: (a) => {
      const status = checked(a, (a(Arg.Third) & ~PROTECTION_MASK) === 0);
      if (!status && a(Arg.Length))
        cpu.protect(a(0), pageUp(a(Arg.Length)), a(Arg.Third) & PROTECTION_MASK);
      return status;
    },
    _madvise: (a) => checked(a, a(Arg.Third) <= Advice.Max),
    _posix_madvise: (a) => (a(Arg.Third) > PosixAdvice.Max ? Errno.Invalid : range(a, true)),
    _mlock: (a) => checked(a, true, false),
    _munlock: (a) => checked(a, true, false),
    _msync: (a) => {
      const flags = a(Arg.Third);
      const valid =
        (flags & ~SYNC_MASK) === 0 && !((flags & Sync.Async) !== 0 && (flags & Sync.Sync) !== 0);
      return checked(a, valid);
    },
    _minherit: (a) => checked(a, a(Arg.Third) <= Inherit.Max),
    _mincore: (a) => {
      const status = checked(a, true);
      if (!status && a(Arg.Length))
        cpu.write(
          a(Arg.Third),
          new Uint8Array(pageUp(a(Arg.Length)) / PAGE_BYTES).fill(MINCORE_INCORE),
        );
      return status;
    },
    _sys_icache_invalidate: (a) => invalidateCode(cpu, a(0), a(1)),
    ___clear_cache: (a) => invalidateCode(cpu, a(0), a(1) - a(0)),
    _sys_dcache_flush: () => undefined,
    _sys_cache_control: (a) => {
      if (a(0) === CacheFunction.PrepareForExecution) invalidateCode(cpu, a(1), a(Arg.Third));
      else if (a(0) !== CacheFunction.FlushData) return Errno.NotSupported;
      return 0;
    },
  };
}
