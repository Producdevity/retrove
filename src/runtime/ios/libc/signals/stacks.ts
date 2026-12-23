import { read32, write32, type GuestMemory } from "../../../memory/guest-memory";
import { Errno } from "../bsd-errno";
import type { SystemImport } from "../system/types";

/** stack_t: the lowest address, the size and the flags of an alternate signal stack. */
const Field = { Address: 0, Size: 4, Flags: 8 } as const;
const StackFlag = { OnStack: 1, Disable: 4 } as const;
const STACK_POINTER = 13;
/** The kernel still accepts the 8 KB stacks that predate MINSIGSTKSZ. */
const MINIMUM_BYTES = 8192;

interface SignalStack {
  readonly address: number;
  readonly size: number;
  readonly flags: number;
}
const NONE: SignalStack = { address: 0, size: 0, flags: StackFlag.Disable };
type StackCpu = GuestMemory & { getReg(register: number): number };

/** Each thread's alternate signal stack. */
export class SignalStacks {
  readonly #stacks = new Map<number, SignalStack>();
  constructor(private readonly cpu: StackCpu) {}
  /** Whether the thread whose registers the CPU holds runs on its alternate stack. */
  #active(stack: SignalStack): boolean {
    const offset = this.cpu.getReg(STACK_POINTER) - stack.address;
    return !(stack.flags & StackFlag.Disable) && offset > 0 && offset <= stack.size;
  }
  /** The stack a handler of the thread in the CPU switches to, unless it is on it already. */
  next(thread: number): SignalStack | undefined {
    const stack = this.#stacks.get(thread) ?? NONE;
    return stack.flags & StackFlag.Disable || this.#active(stack) ? undefined : stack;
  }
  /** Whether the thread in the CPU runs on its alternate stack. */
  active(thread: number): boolean {
    return this.#active(this.#stacks.get(thread) ?? NONE);
  }
  forget(thread: number): void {
    this.#stacks.delete(thread);
  }
  imports(errno: number, threadID: () => number): Record<string, SystemImport> {
    const { cpu } = this;
    const fail = (code: number): number => {
      write32(cpu, errno, code);
      return -1;
    };
    return {
      _sigaltstack: (a) => {
        const thread = threadID(),
          previous = this.#stacks.get(thread) ?? NONE,
          active = this.#active(previous);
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
          write32(cpu, a(1) + Field.Flags, active ? StackFlag.OnStack : previous.flags);
        }
        if (!next) return 0;
        if (active) return fail(Errno.NotPermitted);
        if (next.flags & ~StackFlag.Disable) return fail(Errno.Invalid);
        if (next.flags) this.#stacks.set(thread, { ...previous, flags: StackFlag.Disable });
        else if (next.size < MINIMUM_BYTES) return fail(Errno.NoMemory);
        else this.#stacks.set(thread, next);
        return 0;
      },
    };
  }
}
