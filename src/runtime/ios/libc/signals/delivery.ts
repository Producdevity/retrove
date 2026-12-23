import type { MemoryAccess } from "../../../cpu/translation/runner";
import { write32 } from "../../../memory/guest-memory";
import type { ThreadControl } from "../../threads/thread-control";
import { programCounter } from "../../threads/thread-registers";
import type { GuestThread, ThreadCpu, WaitPoll } from "../../threads/thread-types";
import type { GuestResume } from "../../objc/host";
import { Errno } from "../bsd-errno";
import type { SystemValue } from "../system/types";
import type { IntervalTimers } from "./timers";
import { enterHandler, leaveHandler, SENT, type SignalCause } from "./frame";
import type { SignalStacks } from "./stacks";
import { ActionFlag, Signal, signalBit, type SignalTable } from "./table";

const Register = { Sp: 13, Lr: 14, Pc: 15 } as const;
const ALL_SIGNALS = 0xffff_ffff;
/** SEGV_MAPERR: nothing is mapped at the address. */
const NOT_MAPPED = 1;
const Exception = { Prefetch: 3, Data: 4 } as const;
/** The fault status of an access to an unmapped page, and the bit a write adds. */
const FaultStatus = { Translation: 0x5, Write: 0x800 } as const;

/** A handler that has not returned: its frame, and the wait it interrupted. */
interface Interrupted {
  readonly frame: number;
  /** Whether the frame is on the alternate stack. */
  readonly alternate: boolean;
  readonly wait: WaitPoll | undefined;
}

interface DeliveryParts {
  readonly cpu: ThreadCpu;
  readonly control: ThreadControl;
  readonly table: SignalTable;
  readonly stacks: SignalStacks;
  readonly errno: number;
  readonly returnAddress: number;
  readonly timers: IntervalTimers;
}

/** Starts signal handlers on the threads that catch signals, as the kernel does on a return to user mode. */
export class SignalDelivery {
  readonly #interrupted = new Map<number, Interrupted[]>();
  /** Masks sigsuspend replaced, which come back once the handler returned. */
  readonly #replaced = new Map<number, number>();
  private readonly cpu: ThreadCpu;
  private readonly control: ThreadControl;
  private readonly table: SignalTable;
  constructor(private readonly parts: DeliveryParts) {
    ({ cpu: this.cpu, control: this.control, table: this.table } = parts);
  }
  get waiting(): boolean {
    return this.table.waiting;
  }
  /** Starts the handlers of signals that wait for the current thread; where it goes on from `pc`. */
  arrive(pc: number): number {
    const { table } = this,
      thread = this.control.current;
    let at = pc;
    for (;;) {
      const number = table.take(thread.id, ~table.mask(thread.id) & ALL_SIGNALS);
      if (!number) return at;
      if (this.#caught(number)) at = this.#start(thread, number, at, SENT);
    }
  }
  /** Ends a host call of the current thread with `value`, after the signals that wait for it. */
  settle(value: number): number | GuestResume {
    if (!this.table.waiting) return value;
    this.cpu.setReg(0, value);
    const pc = this.cpu.getReg(Register.Lr),
      resume = this.arrive(pc);
    return resume === pc ? value : { resume };
  }
  /** Sends a signal to one thread; `value` is what the caller gets. */
  send(thread: GuestThread, number: number, value = 0): SystemValue {
    const { control, table } = this;
    if (table.ignores(number)) return value;
    const blocked = table.blocks(thread.id, number);
    if (!blocked) this.#caught(number);
    table.post(number, thread.id);
    if (thread === control.current) return this.settle(value);
    if (blocked || !control.interruptible(thread)) return value;
    const start = (): number => {
      if (table.take(thread.id, signalBit(number)))
        this.#start(thread, number, programCounter(this.cpu), SENT);
      return value;
    };
    return control.access(thread, start, Errno.NoSuchProcess);
  }
  /** Sends a signal to the process: the calling thread takes it, or another that does not block it. */
  sendProcess(number: number): SystemValue {
    const { control, table } = this,
      free = (thread: GuestThread): boolean => !table.blocks(thread.id, number),
      target = free(control.current) ? control.current : control.live().find(free);
    if (target) return this.send(target, number);
    if (!table.ignores(number)) table.post(number);
    return 0;
  }
  /**
   * Sends the signals of timers that ran out, while the current thread stands between two
   * instructions. One that blocks them leaves them to any other thread.
   */
  tick(): void {
    const { control, table } = this,
      thread = control.current;
    for (const number of this.parts.timers.expired()) {
      if (!this.#caught(number)) continue;
      table.post(number);
      if (table.blocks(thread.id, number) || !control.interruptible(thread)) continue;
      table.take(thread.id, signalBit(number));
      this.#start(thread, number, programCounter(this.cpu), SENT, true);
    }
  }
  /** Starts the handler for a fault at `pc`; undefined when the guest does not catch it. */
  fault(pc: number, { address, access }: MemoryAccess): number | undefined {
    const { table, control } = this,
      thread = control.current;
    if (!table.handler(Signal.Segment) || table.blocks(thread.id, Signal.Segment)) return undefined;
    const fetch = access === "fetch",
      status = FaultStatus.Translation | (access === "write" ? FaultStatus.Write : 0);
    return this.#start(thread, Signal.Segment, pc, {
      code: NOT_MAPPED,
      address,
      exception: [fetch ? Exception.Prefetch : Exception.Data, status, address],
    });
  }
  /** Replaces the thread's mask until a handler ran. */
  replaceMask(mask: number): void {
    const { id } = this.control.current;
    this.#replaced.set(id, this.table.mask(id));
    this.table.setMask(id, mask);
  }
  /** The return of a handler: the thread goes on with the registers its frame holds. */
  readonly finish = (): GuestResume => {
    const { cpu } = this,
      { id } = this.control.current,
      frames = this.#interrupted.get(id) ?? [],
      sp = cpu.getReg(Register.Sp),
      at = frames.findLastIndex(({ frame }) => frame === sp),
      interrupted = frames[at];
    if (!interrupted) throw new Error("Guest signal handler returned without its frame");
    // Frames above belong to handlers left by longjmp.
    frames.length = at;
    const { pc, mask } = leaveHandler(cpu, interrupted.frame);
    this.table.setMask(id, mask);
    return { resume: this.arrive(pc), wait: interrupted.wait };
  };
  forget(thread: number): void {
    this.#interrupted.delete(thread);
    this.#replaced.delete(thread);
  }
  /** Whether a handler catches the signal; one that ends the process does so now. */
  #caught(number: number): boolean {
    const { table } = this;
    if (table.ignores(number)) return false;
    if (!table.handler(number)) throw new Error(`Guest received Darwin signal ${number}`);
    return true;
  }
  /** `aside` when the thread's own code is not what asks, so that a wait it is in ends. */
  #start(
    thread: GuestThread,
    number: number,
    pc: number,
    cause: SignalCause,
    aside = thread !== this.control.current,
  ): number {
    const { table, cpu } = this,
      { id } = thread,
      { handler, flags, mask } = table.action(number),
      wait = aside ? this.#interrupt(thread, number) : undefined,
      previous = this.#replaced.get(id) ?? table.mask(id);
    this.#replaced.delete(id);
    const active = this.parts.stacks.active(id),
      stack = flags & ActionFlag.OnStack ? this.parts.stacks.next(id) : undefined;
    const frame = enterHandler(cpu, {
      number,
      handler,
      pc,
      mask: previous,
      cause,
      returnAddress: this.parts.returnAddress,
      stack,
    });
    const alternate = active || stack !== undefined;
    // Frames below the new one on its stack belong to handlers left by longjmp.
    const frames = (this.#interrupted.get(id) ?? []).filter(
      (left) => left.alternate !== alternate || left.frame > frame,
    );
    this.#interrupted.set(id, [...frames, { frame, alternate, wait }]);
    const own = flags & ActionFlag.NoDefer ? 0 : signalBit(number);
    table.setMask(id, table.mask(id) | mask | own);
    if (flags & ActionFlag.ResetHandler) table.resetAction(number);
    cpu.setReg(Register.Pc, handler);
    return handler;
  }
  /** Ends the thread's wait, or takes it away until the handler returned; the latter is the result. */
  #interrupt(thread: GuestThread, number: number): WaitPoll | undefined {
    const { wait } = thread;
    if (!wait) return undefined;
    // The scheduler puts a wait's value in r0, where the handler expects the signal.
    thread.wait = () => number;
    if (!wait.interrupted) return wait;
    write32(this.cpu, this.parts.errno, Errno.Interrupted);
    this.cpu.setReg(0, Number(wait.interrupted()));
    return undefined;
  }
}
