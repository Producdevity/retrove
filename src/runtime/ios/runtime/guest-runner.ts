import type { MemoryAccess } from "../../cpu/translation/runner";
import type { GuestCPU } from "../../cpu/cpu";
import { nextTask } from "../../cpu/worker/next-task";
import { GuestLandingPad } from "../../cxx/landing-pad";
import { write32 } from "../../memory/guest-memory";
import type { SignalDelivery } from "../libc/signals/delivery";
import type { Startup } from "../macho/load";
import type { MachOImage } from "../macho/macho";
import { initialized } from "../objc/runtime-types";
import { leaveBlock, programCounter, setProgramCounter } from "../threads/thread-registers";
import {
  registerValue,
  type FaultStep,
  type Step,
  type StepResult,
  type WaitPoll,
} from "../threads/thread-types";
import type { GuestThreads } from "../threads/threads";
import type { GuestReport } from "./guest-report";
import { THREAD_TIMING_STRIDE, type HostCalls } from "./host-calls";
import { RETURN, type HostStub } from "./host-gates";
import { faultOf, GuestMemoryFault } from "./memory-fault";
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
const YIELD_INTERVAL_MS = 16;
/** Worker time a blocked caller gives runnable threads per wait poll. */
const BLOCKED_SERVICE_MS = 8;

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
  #lastService = 0;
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
    this.nested = nestedCall(this);
    this.nestedSync = (entry, args) => this.#callSync(entry, args);
  }
  /** Guest code may run from here on, with `startup`'s stack as the base of every call. */
  begin(startup: Startup): void {
    this.#startup = startup;
    this.#lastYield = performance.now();
    this.#lastService = this.#lastYield;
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
        if (threads.control.holds(threads.control.current)) pc = await this.#held(pc);
        let result = this.step(pc);
        if (result instanceof Promise) result = await result;
        if (!result.done && result.unwind) throw result.unwind;
        if (result.done) return result.value;
        pc = result.pc;
        // Another thread can read and change this one's registers while it is served.
        const { wait } = result;
        if (wait) pc = await this.#outside(pc, () => this.#block(wait));
        // Worker threads wait on their host calls; answer them at every slice boundary.
        if (threads.remote?.pending()) pc = await this.#outside(pc, threads.serviceRemote);
        if (result.budget || performance.now() - this.#lastService > SERVICE_INTERVAL_MS) {
          if (threads.ready() || this.signals?.due) pc = await this.#outside(pc, this.service);
          else {
            const serving = this.service();
            if (serving) await serving;
          }
        }
        if (this.#turnDue()) pc = await this.#outside(pc, this.#turn);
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
    leaveBlock(cpu);
    cpu.setReg(Register.Sp, sp);
    cpu.setReg(Register.Lr, RETURN);
    for (const [i, arg] of args.entries()) {
      if (i < Register.Arguments) cpu.setReg(i, arg);
      else write32(cpu, sp + (i - Register.Arguments) * WORD_BYTES, arg);
    }
  }
  /** Runs other threads' work while this one stands at `pc`; returns where it goes on. */
  async #outside(pc: number, work: () => Promise<void> | undefined): Promise<number> {
    // The slice whose host call started this one still has to unwind, and leaves its own PC behind.
    await Promise.resolve();
    setProgramCounter(this.cpu, pc);
    await this.threads.control.aside(work);
    return programCounter(this.cpu);
  }
  /** Keeps a suspended thread at `pc` until another one resumes it. */
  #held(pc: number): Promise<number> {
    const { control } = this.threads,
      thread = control.current;
    return this.#outside(pc, async () => {
      while (control.holds(thread)) {
        this.signal?.throwIfAborted();
        await this.service(BLOCKED_SERVICE_MS);
        if (control.holds(thread)) await this.yieldToBrowser();
      }
    });
  }
  #callSync(entry: number, args: readonly number[]): number {
    const { cpu, calls, threads } = this,
      { sliceStarted } = calls,
      sp = nestedStack(this, args),
      state = cpu.saveState(),
      returned = threads.control.callback();
    try {
      this.#enter(args, sp);
      for (let pc = entry; ;) {
        const result = this.step(pc);
        if (result instanceof Promise) {
          result.catch(() => undefined);
          throw Error("Guest callback needed to wait inside a synchronous host call");
        }
        if (result.done) return result.value;
        if (result.unwind) {
          if (threads.leaves(sp, result.unwind.sp)) throw result.unwind;
          pc = result.unwind.restore(cpu);
          continue;
        }
        if (result.wait) throw Error("Guest callback blocked inside a synchronous host call");
        pc = result.pc;
      }
    } finally {
      returned();
      cpu.restoreState(state);
      cpu.freeState(state);
      calls.resumeSlice(sliceStarted);
    }
  }
  async #block(wait: WaitPoll): Promise<void> {
    const thread = this.threads.control.current,
      outer = thread.wait;
    thread.wait = wait;
    for (;;) {
      this.signal?.throwIfAborted();
      const value = thread.wait();
      if (value !== undefined) {
        thread.wait = outer;
        this.cpu.setReg(0, registerValue(value));
        return;
      }
      // The blocked caller has yielded its CPU to runnable threads.
      await this.service(BLOCKED_SERVICE_MS);
      await this.yieldToBrowser();
    }
  }
  readonly service = (workerBudgetMs = 0, mainRunLoopTurn = false): Promise<void> | undefined => {
    this.#lastService = performance.now();
    const running = this.threads.advance(this.step, this.nested, workerBudgetMs);
    return running ? running.then(() => this.#pump(mainRunLoopTurn)) : this.#pump(mainRunLoopTurn);
  };
  #pump(mainRunLoopTurn: boolean): Promise<void> | undefined {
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
