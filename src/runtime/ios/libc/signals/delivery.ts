import type { MemoryAccess } from "../../../cpu/translation/runner";
import { write32 } from "../../../memory/guest-memory";
import type { ThreadControl } from "../../threads/thread-control";
import { programCounter } from "../../threads/thread-registers";
import { readThreadState } from "../../threads/thread-state";
import type { GuestThread, ThreadCpu, WaitPoll } from "../../threads/thread-types";
import type { GuestResume } from "../../objc/host";
import { Errno } from "../bsd-errno";
import type { SystemValue } from "../system/types";
import type { IntervalTimers } from "./timers";
import { FaultRetries, type FaultAttempt } from "./fault-retries";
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

/** What interrupted code goes on with: the wait it is in, or a host call that failed with EINTR. */
interface Unfinished {
  /** The error that ends the run if the handler changes nothing: a host function that cannot start again. */
  readonly error?: Error | undefined;
  readonly wait?: WaitPoll | undefined;
  readonly failed?: boolean | undefined;
  /** The fault that stopped it. */
  readonly fault?: FaultAttempt | undefined;
}
/** A handler that has not returned: its frame, and what it interrupted. */
interface Interrupted extends Unfinished {
  readonly frame: number;
  /** Whether the frame is on the alternate stack. */
  readonly alternate: boolean;
}

interface DeliveryParts {
  readonly cpu: ThreadCpu;
  readonly control: ThreadControl;
  readonly table: SignalTable;
  readonly stacks: SignalStacks;
  readonly returnAddress: number;
  readonly timers: IntervalTimers;
}

/** Starts signal handlers on the threads that catch signals, as the kernel does on a return to user mode. */
export class SignalDelivery {
  readonly #interrupted = new Map<number, Interrupted[]>();
  /** Masks sigsuspend replaced, which come back once the handler returned. */
  readonly #replaced = new Map<number, number>();
  readonly #retries = new FaultRetries();
  /** Timer signals for worker threads that did not stand still yet. */
  #sending: WaitPoll[] = [];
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
    return this.#arrive(pc).resume;
  }
  /** The same for a thread whose host call begins to wait, and returns to `pc` afterwards. */
  begin(pc: number, wait: WaitPoll): GuestResume {
    return this.#arrive(pc, { wait });
  }
  /** `left` is what the code at `pc` goes on with: the first handler ends its wait, or its frame keeps it. */
  #arrive(pc: number, left: Unfinished = {}): GuestResume {
    const { table } = this,
      thread = this.control.current;
    let resume = pc;
    for (;;) {
      const number = table.take(thread.id, ~table.mask(thread.id) & ALL_SIGNALS);
      if (!number) break;
      if (!this.#caught(number)) continue;
      resume = this.#start(thread, number, resume, SENT, left.wait ? this.#cut(left.wait) : left);
      left = {};
    }
    if (left.failed) this.#fail(thread);
    return { resume, wait: left.wait };
  }
  /** Ends a host call of the current thread with `value`, after the signals that wait for it. */
  settle(value: number, left?: Unfinished): number | GuestResume {
    if (!this.table.waiting) return value;
    this.cpu.setReg(0, value);
    const pc = this.cpu.getReg(Register.Lr),
      { resume } = this.#arrive(pc, left);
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
        this.#start(thread, number, programCounter(this.cpu), SENT, this.#interrupt(thread));
      return value;
    };
    return control.access(thread, start, Errno.NoSuchProcess);
  }
  /** Sends a signal to the process: the calling thread takes it, or another that does not block it. */
  sendProcess(number: number): SystemValue {
    const target = this.#receiver(number);
    if (target) return this.send(target, number);
    if (!this.table.ignores(number)) this.table.post(number);
    return 0;
  }
  /** The thread that takes a signal sent to the process, unless all block it. */
  #receiver(number: number): GuestThread | undefined {
    const { control, table } = this,
      free = (thread: GuestThread): boolean => !table.blocks(thread.id, number);
    return free(control.current) ? control.current : control.live().find(free);
  }
  /** Whether `tick` has anything to send. */
  get due(): boolean {
    return this.parts.timers.due || this.#sending.length > 0;
  }
  /**
   * Sends the signals of timers that ran out to the process, from no thread's code: the current
   * one may stand between two instructions.
   */
  tick(): void {
    const { control, table } = this,
      thread = control.current;
    if (this.#sending.length) this.#sending = this.#sending.filter((sent) => sent() === undefined);
    if (!this.parts.timers.due) return;
    for (const number of this.parts.timers.expired()) {
      if (this.#receiver(number) !== thread) {
        const sent = this.sendProcess(number);
        if (typeof sent === "object" && "wait" in sent && sent.wait) this.#sending.push(sent.wait);
      } else if (this.#caught(number)) {
        if (control.interruptible(thread))
          this.#start(thread, number, programCounter(this.cpu), SENT, this.#interrupt(thread));
        else table.post(number, thread.id);
      }
    }
  }
  /** Whether `called` has anything to note. */
  get retrying(): boolean {
    return this.#retries.any;
  }
  /** Notes that the thread calls the system at `gate`, so a fault after it is no retry of one elsewhere. */
  called(thread: number, gate: number): void {
    this.#retries.called(thread, gate);
  }
  /**
   * Starts the handler for a fault at `pc`; undefined when the guest does not catch it, or not to any effect.
   * `error` is thrown when the handler returns to `pc`, where the thread cannot go on.
   */
  fault(pc: number, { address, access }: MemoryAccess, error?: Error): number | undefined {
    const { table, control } = this,
      thread = control.current;
    if (!table.handler(Signal.Segment) || table.blocks(thread.id, Signal.Segment)) return undefined;
    const attempt = this.#retries.next(thread.id, pc, address, readThreadState(this.cpu));
    if (!attempt) return undefined;
    const fetch = access === "fetch",
      status = FaultStatus.Translation | (access === "write" ? FaultStatus.Write : 0);
    const cause: SignalCause = {
      code: NOT_MAPPED,
      address,
      exception: [fetch ? Exception.Prefetch : Exception.Data, status, address],
    };
    return this.#start(thread, Signal.Segment, pc, cause, { fault: attempt, error });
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
    const { wait, failed, fault, error } = interrupted;
    if (error && pc === fault?.pc) throw error;
    if (fault) this.#retries.returned(id, fault, pc);
    return this.#arrive(pc, { wait, failed });
  };
  forget(thread: number): void {
    this.#interrupted.delete(thread);
    this.#replaced.delete(thread);
    this.#retries.forget(thread);
  }
  /** Whether a handler catches the signal; one that ends the process does so now. */
  #caught(number: number): boolean {
    const { table } = this;
    if (table.ignores(number)) return false;
    if (!table.handler(number)) throw new Error(`Guest received Darwin signal ${number}`);
    return true;
  }
  /** `left` is what the interrupted code goes on with once the handler returned. */
  #start(
    thread: GuestThread,
    number: number,
    pc: number,
    cause: SignalCause,
    left: Unfinished,
  ): number {
    const { table, cpu, control } = this,
      { stacks } = this.parts,
      { id } = thread,
      { handler, flags, mask } = table.action(number),
      previous = this.#replaced.get(id) ?? table.mask(id);
    this.#replaced.delete(id);
    control.interruptCalls(thread, () => {
      this.#fail(thread);
    });
    const active = stacks.active(thread),
      stack = flags & ActionFlag.OnStack ? stacks.next(thread) : undefined;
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
      (other) => other.alternate !== alternate || other.frame > frame,
    );
    this.#interrupted.set(id, [...frames, { ...left, frame, alternate }]);
    const own = flags & ActionFlag.NoDefer ? 0 : signalBit(number);
    table.setMask(id, table.mask(id) | mask | own);
    if (flags & ActionFlag.ResetHandler) table.resetAction(number);
    cpu.setReg(Register.Pc, handler);
    return handler;
  }
  #fail(thread: GuestThread): void {
    write32(this.cpu, this.control.errno(thread), Errno.Interrupted);
  }
  /** Ends the thread's wait, or takes it away until the handler returned. */
  #interrupt(thread: GuestThread): Unfinished {
    const { wait } = thread;
    if (!wait) return {};
    thread.wait = this.control.settled(thread);
    return this.#cut(wait);
  }
  /** Ends a wait that can end early, its value in r0; the result is what goes on later. */
  #cut(wait: WaitPoll): Unfinished {
    if (!wait.interrupted) return { wait };
    this.cpu.setReg(0, Number(wait.interrupted()));
    return { failed: true };
  }
}
