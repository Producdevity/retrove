import type { MemoryAccess } from "../../cpu/translation/runner";
import type { GuestCPU } from "../../cpu/cpu";
import { nextTask } from "../../cpu/worker/next-task";
import { GuestLandingPad } from "../../cxx/landing-pad";
import { write32 } from "../../memory/guest-memory";
import type { SignalDelivery } from "../libc/signals/delivery";
import type { Startup } from "../macho/load";
import type { MachOImage } from "../macho/macho";
import { initialized } from "../objc/runtime-types";
import { ThreadExit } from "../threads/thread-exit";
import { programCounter } from "../threads/thread-registers";
import { type FaultStep, type Step, type StepResult } from "../threads/thread-types";
import type { GuestThreads } from "../threads/threads";
import type { GuestReport } from "./guest-report";
import { THREAD_TIMING_STRIDE, type HostCalls } from "./host-calls";
import { RETURN, type HostStub } from "./host-gates";
import { faultOf, GuestMemoryFault } from "./memory-fault";
import { GuestWaits } from "./guest-waits";
import { inOrder, unsettled, type Pump } from "./in-order";
import { nestedCall, nestedStack, type RuntimeCall } from "./nested-call";

const Register = { Arguments: 4, Sp: 13, Lr: 14 } as const;
const WORD_BYTES = 4;
/** Guest call boundary room below the raw startup stack. */
const BASE_FRAME = 32;
const SLICE_INSTRUCTIONS = 65536;
/** A slice that meets new code ends after this long, so the page draws and answers between translations. */
const TRANSLATING_SLICE_MS = 8;
const SLICE = {
  until: RETURN,
  count: SLICE_INSTRUCTIONS,
  translatingMs: TRANSLATING_SLICE_MS,
} as const;
const SERVICE_INTERVAL_MS = 4;
/** A thread whose wait has ended gets its turn earlier, but no more often than this. */
const WAKE_INTERVAL_MS = 1;
const YIELD_INTERVAL_MS = 16;

/** The main run loop's per-turn work, once the frameworks behind it exist. */
export interface MainLoop {
  readonly sounds: { pump(): Promise<void> | undefined };
  readonly queues: { pump(): Promise<void> | undefined };
}

/** Drives guest code: CPU slices, host imports at gates, nested calls and cooperative threads. */
export class GuestRunner {
  mainLoop: MainLoop | undefined;
  signals: SignalDelivery | undefined;
  #startup: Startup | undefined;
  #lastYield = 0;
  /** When busy guest code next gives the other threads a turn. */
  #nextService = 0;
  readonly #pumps: readonly Pump[] = [
    () => this.report.state.parts.audio?.pump(),
    // After the callbacks, so that a handler does not wait below one.
    () => {
      this.signals?.tick();
      return undefined;
    },
  ];
  readonly #mainPumps: readonly Pump[] = [
    ...this.#pumps,
    () => unsettled(this.#objc.pumpMainQueue()),
    () => this.#objc.pumpMovies(),
    () => this.#objc.pumpAlerts(),
    () => this.#objc.pumpAudioPlayers(),
    () => initialized(this.report.state.parts.audio, "audio").pumpSession(this.#objc),
    () => initialized(this.mainLoop, "sounds").sounds.pump(),
    () => initialized(this.mainLoop, "sounds").queues.pump(),
  ];
  readonly #waits: GuestWaits;
  readonly nested: RuntimeCall;
  /** Runs guest code to completion without yielding, for callbacks a synchronous host function waits on. */
  readonly nestedSync: (entry: number, args: readonly number[]) => number;
  constructor(
    readonly cpu: GuestCPU,
    readonly threads: GuestThreads,
    private readonly report: GuestReport,
    private readonly calls: HostCalls,
    private readonly stubs: ReadonlyMap<number, HostStub>,
    private readonly image: MachOImage,
    private readonly signal: AbortSignal | undefined,
  ) {
    this.#waits = new GuestWaits(this, report.state.active, signal);
    this.nested = nestedCall(this);
    this.nestedSync = (entry, args) => this.#callSync(entry, args);
  }
  /** Guest code may run from here on, with `startup`'s stack as the base of every call. */
  begin(startup: Startup): void {
    this.#startup = startup;
    this.#lastYield = performance.now();
  }
  get #objc() {
    return initialized(this.report.state.parts.objc, "objc");
  }
  get startup(): Startup {
    return initialized(this.#startup, "startup");
  }
  get baseSP(): number {
    return this.startup.rawStack - BASE_FRAME;
  }
  /** Runs guest code at `entry` until it returns to the runtime's return gate. */
  async call(
    entry: number,
    args: readonly number[],
    raw = false,
    sp = this.baseSP,
  ): Promise<number> {
    const { cpu, signal, threads } = this;
    this.#enter(args, sp);
    if (raw) cpu.setReg(Register.Sp, this.startup.rawStack);
    let pc = entry;
    for (;;) {
      signal?.throwIfAborted();
      try {
        if (threads.control.holds(threads.control.current)) pc = await this.#waits.held(pc);
        let result = this.step(pc);
        if (result instanceof Promise) result = await result;
        if (!result.done && result.unwind) throw result.unwind;
        if (result.done) {
          if (!result.exits) return result.value;
          // Here, as their records are in frames that the host calls below this one leave.
          for (const [routine, argument] of threads.cleanups())
            await this.nested(routine, [argument]);
          if (raw) return result.value;
          throw new ThreadExit(result.value);
        }
        pc = result.pc;
        // Another thread can read and change this one's registers while it is served.
        const { wait } = result;
        if (wait) pc = await this.#waits.outside(pc, () => this.#waits.block(wait));
        // Worker threads wait on their host calls; answer them at every slice boundary.
        if (threads.remote?.pending()) {
          pc = await this.#waits.outside(pc, threads.serviceRemote);
          this.#planService();
        }
        if (result.budget || performance.now() > this.#nextService)
          pc = await this.#share(pc, result.budget);
        if (this.#turnDue()) pc = await this.#waits.outside(pc, this.#turn);
      } catch (error) {
        // A C++ throw can cross a guest callback invoked from a host import. Pass the transfer
        // back through nested() until its owning stack is active, then restore the registers
        // recorded by the guest compiler.
        if (
          !(error instanceof GuestLandingPad) ||
          error.thread !== threads.funcs._pthread_self() ||
          threads.leaves(raw ? this.startup.rawStack : sp, error.sp)
        )
          throw error;
        pc = error.restore(cpu);
      }
    }
  }
  /** Lets the other threads run when it is time; returns where this one goes on. */
  #share(pc: number, spent = false): number | Promise<number> {
    const { threads } = this,
      ends = threads.turnEnds(spent);
    if (ends !== undefined) {
      this.#nextService = ends;
      if (performance.now() < ends) return pc;
      // The main thread goes on as well, which it could not below this one.
      return this.#waits.outside(pc, () => this.#waits.pause());
    }
    if (threads.ready() || this.signals?.due) return this.#waits.outside(pc, this.service);
    // Not `service`: a wait may end meanwhile, and nobody else runs while this thread is in a call.
    const pumping = this.#pump(false);
    return pumping ? pumping.then(() => pc) : pc;
  }
  /** The page's turn if it had none for a while. `call` takes it only between slices, so a run of short calls must. */
  dueTurn(intervalMs = YIELD_INTERVAL_MS): Promise<void> | undefined {
    return this.#turnDue(intervalMs) ? this.#turn() : undefined;
  }
  #turnDue(intervalMs = YIELD_INTERVAL_MS): boolean {
    return performance.now() - this.#lastYield > intervalMs;
  }
  readonly #turn = async (): Promise<void> => {
    await this.yieldToBrowser(nextTask());
    this.#lastYield = performance.now();
  };
  /** Sets the registers and stack a function called at `sp` finds. */
  #enter(args: readonly number[], sp: number): void {
    const { cpu } = this;
    cpu.leaveBlock();
    cpu.setReg(Register.Sp, sp);
    cpu.setReg(Register.Lr, RETURN);
    for (const [i, arg] of args.entries()) {
      if (i < Register.Arguments) cpu.setReg(i, arg);
      else write32(cpu, sp + (i - Register.Arguments) * WORD_BYTES, arg);
    }
  }
  #callSync(entry: number, args: readonly number[]): number {
    const { cpu, calls, threads } = this,
      { sliceStarted } = calls,
      sp = nestedStack(this, args),
      state = cpu.saveState(),
      thread = threads.control.callback();
    try {
      this.#enter(args, sp);
      for (let pc = entry; ;) {
        const result = this.step(pc);
        if (result instanceof Promise) {
          result.catch(() => undefined);
          throw Error("Guest callback needed to wait inside a synchronous host call");
        }
        if (result.done) {
          if (!result.exits) return result.value;
          for (const [routine, argument] of threads.cleanups()) this.#callSync(routine, [argument]);
          throw new ThreadExit(result.value);
        }
        if (result.unwind) {
          if (threads.leaves(sp, result.unwind.sp)) throw result.unwind;
          pc = result.unwind.restore(cpu);
          continue;
        }
        if (result.wait) throw Error("Guest callback blocked inside a synchronous host call");
        pc = result.pc;
      }
    } finally {
      threads.control.returned(thread);
      cpu.restoreState(state);
      cpu.freeState(state);
      calls.resumeSlice(sliceStarted);
    }
  }
  readonly service = (workerBudgetMs = 0, mainRunLoopTurn = false): Promise<void> | undefined => {
    const running = this.threads.advance(this.step, this.nested, workerBudgetMs);
    return running ? running.then(() => this.#pump(mainRunLoopTurn)) : this.#pump(mainRunLoopTurn);
  };
  #planService(): void {
    // From now on, however long the others took: this thread has work of its own.
    const now = performance.now(),
      // Zero for a thread that can run now, which waits for its share of the time.
      wakes = this.threads.wakesAt() || Infinity;
    this.#nextService =
      now + Math.min(SERVICE_INTERVAL_MS, Math.max(WAKE_INTERVAL_MS, wakes - now));
  }
  #pump(mainRunLoopTurn: boolean): Promise<void> | undefined {
    this.#planService();
    const onMain = mainRunLoopTurn && this.threads.funcs._pthread_main_np();
    return inOrder(onMain ? this.#mainPumps : this.#pumps);
  }
  /** Without `turn` it waits for a timer, which browsers slow down, so that a blocked caller does not spin. */
  async yieldToBrowser(
    turn = new Promise<void>((resolve) => setTimeout(resolve, 0)),
  ): Promise<void> {
    const { threads } = this;
    const before = performance.now();
    await (threads.remote ? threads.idle(turn) : turn);
    this.report.state.yieldMilliseconds += performance.now() - before;
  }
  /** Host imports that return plain values complete without a microtask turn; only promises are awaited. */
  readonly step: Step = (pc) =>
    this.#captured(() => this.#execute(this.signals?.waiting ? this.signals.arrive(pc) : pc));
  readonly fault: FaultStep = (pc, fault) => this.#captured(() => this.#fault(pc, fault));
  #captured(run: () => StepResult | Promise<StepResult>): StepResult | Promise<StepResult> {
    const { report } = this;
    // Capture before nested guest callbacks and cooperative threads restore their caller's registers.
    try {
      const result = run();
      return result instanceof Promise
        ? result.catch((error: unknown) => {
            report.captureFault(error);
            throw error;
          })
        : result;
    } catch (error) {
      report.captureFault(error);
      throw error;
    }
  }
  #fault(pc: number, fault: MemoryAccess, cause?: unknown): StepResult {
    const handler = this.signals?.fault(pc, fault);
    if (handler === undefined) throw cause ?? new GuestMemoryFault(pc, fault);
    return { pc: handler };
  }
  #run(pc: number): ReturnType<GuestCPU["run"]> | StepResult {
    try {
      return this.cpu.run(pc, SLICE);
    } catch (error) {
      const fault = faultOf(error);
      if (!fault) throw error;
      return this.#fault(programCounter(this.cpu), fault, error);
    }
  }
  #execute(pc: number): StepResult | Promise<StepResult> {
    const { cpu, threads, calls } = this,
      { state } = this.report;
    state.cpuSlices++;
    if (this.stubs.has(pc)) {
      calls.pending = pc;
      return calls.finishPending();
    }
    calls.sliceStarted = performance.now();
    let result;
    if (state.cpuSlices % THREAD_TIMING_STRIDE) result = this.#run(pc);
    else {
      // One slice in THREAD_TIMING_STRIDE is timed: reading the clock on every slice costs more than the estimate is worth.
      const started = performance.now();
      result = this.#run(pc);
      const thread = threads.funcs._pthread_self();
      state.threadCpuMs.set(
        thread,
        (state.threadCpuMs.get(thread) ?? 0) + (performance.now() - started) * THREAD_TIMING_STRIDE,
      );
    }
    if (!("reason" in result)) return result;
    if (result.reason === "fault") return this.#fault(result.pc, result);
    if (result.reason === "until") return { done: true, value: cpu.getReg(0) };
    if (result.reason === "budget") {
      state.budgetSlices++;
      state.executionMetrics.sample(
        threads.funcs._pthread_self(),
        result.pc,
        this.image.symbolAt(result.pc),
      );
      return { pc: result.pc, budget: true };
    }
    return calls.finishPending();
  }
}
