import { read32, write32, type GuestMemory } from "../../../memory/guest-memory";
import { Errno } from "../bsd-errno";
import type { SystemImport } from "./types";

/** stack_t: the lowest address, the size and the flags of an alternate signal stack. */
const Field = { Address: 0, Size: 4, Flags: 8 } as const;
const DISABLE = 4;
/** The kernel still accepts the 8 KB stacks that predate MINSIGSTKSZ. */
const MINIMUM_BYTES = 8192;

interface SignalStack {
  readonly address: number;
  readonly size: number;
  readonly flags: number;
}
const NONE: SignalStack = { address: 0, size: 0, flags: DISABLE };

/** sigaltstack: each thread's alternate stack. Handlers here always run on the current stack. */
export function signalStackImports(
  cpu: GuestMemory,
  errno: number,
  threadID: () => number,
): Record<string, SystemImport> {
  const stacks = new Map<number, SignalStack>();
  const fail = (code: number): number => {
    write32(cpu, errno, code);
    return -1;
  };
  return {
    _sigaltstack: (a) => {
      const thread = threadID(),
        previous = stacks.get(thread) ?? NONE;
      const next = a(0)
        ? {
            address: read32(cpu, a(0) + Field.Address),
            size: read32(cpu, a(0) + Field.Size),
            flags: read32(cpu, a(0) + Field.Flags),
          }
        : undefined;
      if (a(1)) {
        write32(cpu, a(1) + Field.Address, previous.address);
        write32(cpu, a(1) + Field.Size, previous.size);
        write32(cpu, a(1) + Field.Flags, previous.flags);
      }
      if (!next) return 0;
      if (next.flags & ~DISABLE) return fail(Errno.Invalid);
      if (next.flags & DISABLE) stacks.set(thread, { ...previous, flags: DISABLE });
      else if (next.size < MINIMUM_BYTES) return fail(Errno.NoMemory);
      else stacks.set(thread, next);
      return 0;
    },
  };
}
