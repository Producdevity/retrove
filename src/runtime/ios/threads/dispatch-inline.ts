import { compareExchange32, store32 } from "../../memory/guest-atomics";
import { read32, readString, write32 } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import { UINT32_MAX, type GuestJump, type HostWait } from "../libc/guest-imports";
import type { HostResult } from "../objc/host";
import type { DispatchContext } from "./dispatch-context";
import type { DispatchQueue } from "./dispatch-queues";

const Register = { Argument: 0, Stack: 13, Link: 14 } as const;
const ONCE_PENDING = 1;
const FRAME_BYTES = 8;

export type HostGate = (
  identity: { library: string; name: string },
  handler: () => GuestJump,
) => number;

/** A call whose function has not returned. */
interface Frame {
  readonly thread: number;
  readonly stackPointer: number;
  readonly finish: () => void;
}

/** Calls that run a guest function on the calling thread and return to the guest afterwards. */
export class InlineCalls {
  #onceReturn = 0;
  #runReturn = 0;
  #runs = 0;
  readonly #frames = new Map<number, Frame>();
  constructor(
    private readonly context: DispatchContext,
    private readonly stackBottom: () => number,
    private readonly hostGate: HostGate | undefined,
  ) {}

  /** Finishes the calls of the current thread that an exception left. */
  unwound(stackPointer: number): void {
    const thread = this.context.scheduler.caller();
    for (const [run, frame] of [...this.#frames].reverse())
      if (frame.thread === thread && frame.stackPointer <= stackPointer) this.#leave(run);
  }
  #leave(run: number): void {
    const frame = this.#frames.get(run);
    this.#frames.delete(run);
    frame?.finish();
  }
  /**
   * Leaves the original return address and callback state on this pthread's guest stack, so a
   * blocked function can yield back to the thread scheduler.
   */
  #invokeOnCaller(fn: number, arg: number, value: number, gate: number): GuestJump {
    const { cpu } = this.context;
    const sp = cpu.getReg(Register.Stack) - FRAME_BYTES;
    if (sp < this.stackBottom()) throw new Error("Guest stack exhausted entering a dispatch block");
    write32(cpu, sp, cpu.getReg(Register.Link));
    write32(cpu, sp + WORD_BYTES, value);
    cpu.setReg(Register.Stack, sp);
    cpu.setReg(Register.Link, gate);
    cpu.setReg(Register.Argument, arg);
    return { jump: fn };
  }

  #continuation(name: string, finish: (value: number) => void): number {
    if (!this.hostGate) throw new Error("Host gates are unavailable");
    return this.hostGate({ library: "libdispatch", name }, () => {
      const { cpu } = this.context;
      const sp = cpu.getReg(Register.Stack),
        link = read32(cpu, sp);
      finish(read32(cpu, sp + WORD_BYTES));
      // The inline callers return void or an int that is 0 on success (pthread_once).
      cpu.setReg(Register.Argument, 0);
      cpu.setReg(Register.Stack, sp + FRAME_BYTES);
      cpu.setReg(Register.Link, link);
      return { jump: link };
    });
  }

  /** Runs a function on the calling thread, and `finish` once it returned. */
  run(fn: number, arg: number, finish: () => void): GuestJump | Promise<void> {
    if (!this.hostGate)
      return this.context
        .nested(fn, [arg])
        .finally(finish)
        .then(() => undefined);
    this.#runReturn ||= this.#continuation("dispatch block return", (run) => this.#leave(run));
    const { cpu, scheduler } = this.context,
      jump = this.#invokeOnCaller(fn, arg, ++this.#runs, this.#runReturn);
    this.#frames.set(this.#runs, {
      ...{ thread: scheduler.caller(), stackPointer: cpu.getReg(Register.Stack), finish },
    });
    return jump;
  }

  once(at: number, fn: number, arg: number): HostWait | GuestJump | Promise<undefined> | undefined {
    const { cpu } = this.context;
    // Guest code tests the predicate inline, so claiming and publishing it must be atomic.
    const claimed = compareExchange32(cpu, at, 0, ONCE_PENDING);
    if (claimed === UINT32_MAX) return undefined;
    if (claimed) return { wait: () => (read32(cpu, at) === UINT32_MAX ? 0 : undefined) };
    if (this.hostGate) {
      this.#onceReturn ||= this.#continuation("dispatch_once block return", (token) => {
        store32(cpu, token, UINT32_MAX);
      });
      return this.#invokeOnCaller(fn, arg, at, this.#onceReturn);
    }
    return this.#nestedOnce(at, fn, arg);
  }

  async #nestedOnce(at: number, fn: number, arg: number): Promise<undefined> {
    const { cpu, nested } = this.context;
    try {
      await nested(fn, [arg]);
      store32(cpu, at, UINT32_MAX);
    } catch (error) {
      store32(cpu, at, 0);
      throw error;
    }
    return undefined;
  }

  /** dispatch_sync and dispatch_barrier_sync: run now when the queue allows it, else wait for it. */
  sync(
    queue: DispatchQueue,
    fn: number,
    arg: number,
    barrier: boolean,
  ): HostResult | Promise<void> {
    const { scheduler, cpu } = this.context;
    const blocked = scheduler.deadlockedOn(queue, barrier);
    if (blocked)
      throw new Error(
        `Synchronous dispatch to the serial queue "${readString(cpu, blocked.label)}" ` +
          "would deadlock: the calling thread already owns or waits for it",
      );
    if (scheduler.canRunInline(queue, barrier)) return this.#inline(queue, fn, arg, barrier);
    const job = { done: false };
    scheduler.post(queue, {
      fn,
      args: [arg],
      barrier,
      done: () => {
        job.done = true;
      },
    });
    return { wait: () => (job.done ? 0 : undefined) };
  }

  #inline(
    queue: DispatchQueue,
    fn: number,
    arg: number,
    barrier: boolean,
  ): GuestJump | Promise<void> {
    const { scheduler } = this.context;
    scheduler.enterInline(queue, barrier);
    return this.run(fn, arg, () => scheduler.leaveInline(queue));
  }
}
