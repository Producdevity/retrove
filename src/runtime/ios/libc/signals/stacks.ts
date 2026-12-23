import { read32, write32, type GuestMemory } from "../../../memory/guest-memory";
import { Errno } from "../bsd-errno";
import type { SystemImport } from "../system/types";
import type { ThreadControl } from "../../threads/thread-control";
import { onStack, type GuestThread, type StackMemory } from "../../threads/thread-types";

/** stack_t: the lowest address, the size and the flags of an alternate signal stack. */
const Field = { Address: 0, Size: 4, Flags: 8 } as const;
const StackFlag = { OnStack: 1, Disable: 4 } as const;
const STACK_POINTER = 13;
/** The kernel still accepts the 8 KB stacks that predate MINSIGSTKSZ. */
const MINIMUM_BYTES = 8192;

const NONE: StackMemory = { address: 0, size: 0 };
type StackCpu = GuestMemory & { getReg(register: number): number };

/** Each thread's alternate signal stack. */
export class SignalStacks {
  constructor(
    private readonly cpu: StackCpu,
    private readonly control: Pick<ThreadControl, "current">,
  ) {}
  /** Whether the thread, whose registers the CPU holds, runs on its alternate stack. */
  active({ signalStack }: GuestThread): boolean {
    return signalStack !== undefined && onStack(signalStack, this.cpu.getReg(STACK_POINTER));
  }
  /** The stack a handler of the thread in the CPU switches to, unless it is on it already. */
  next(thread: GuestThread): StackMemory | undefined {
    return this.active(thread) ? undefined : thread.signalStack;
  }
  imports(errno: number): Record<string, SystemImport> {
    const { cpu } = this;
    const fail = (code: number): number => {
      write32(cpu, errno, code);
      return -1;
    };
    return {
      _sigaltstack: (a) => {
        const thread = this.control.current,
          { signalStack } = thread,
          previous = signalStack ?? NONE,
          disabled = signalStack ? 0 : StackFlag.Disable,
          active = this.active(thread);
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
          write32(cpu, a(1) + Field.Flags, active ? StackFlag.OnStack : disabled);
        }
        if (!next) return 0;
        if (active) return fail(Errno.NotPermitted);
        if (next.flags & ~StackFlag.Disable) return fail(Errno.Invalid);
        if (next.flags) thread.signalStack = undefined;
        else if (next.size < MINIMUM_BYTES) return fail(Errno.NoMemory);
        else thread.signalStack = { address: next.address, size: next.size };
        return 0;
      },
    };
  }
}
