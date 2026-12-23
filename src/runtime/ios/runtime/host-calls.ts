import type { GuestCPU } from "../../cpu/cpu";
import { GuestLandingPad } from "../../cxx/landing-pad";
import { GuestWords } from "../objc/host";
import { DRAW_CALLS } from "../../graphics/draw-calls";
import { read32 } from "../../memory/guest-memory";
import { UnmappedAccess } from "../../memory/unmapped-access";
import { registerValue, type StepResult, type WaitPoll } from "../threads/thread-types";
import { ThreadExit } from "../threads/thread-exit";
import type { SignalDelivery } from "../libc/signals/delivery";
import type { GuestThreads } from "../threads/threads";
import { GuestExit } from "./fault";
import type { GuestReport } from "./guest-report";
import type { HostStub } from "./host-gates";
import { hex, label } from "./snapshot";

const Register = { Arguments: 4, Sp: 13, Lr: 14, High: 1 } as const;
const WORD_BYTES = 4;
const HIGH_WORD_SHIFT = 32n;
const LOW_WORD = 0xffffffffn;
/** One in-place import in this many is timed; reading the clock on every call costs more than the estimate is worth. */
export const THREAD_TIMING_STRIDE = 64;
/** A slice whose time goes into in-place imports ends after this long; its budget counts only loops and entries. */
const HOST_SLICE_MS = 8;
/** After a call this long, so many more of the same import are timed: a few of them would hold a slice. */
const SLOW_CALL_MS = 1;
const WATCHED_CALLS = 16;

/** A call the runner finishes. */
interface CallSite {
  readonly host: HostStub;
  readonly gate: number;
  readonly lr: number;
  /** The guest work done when the call began. */
  readonly work: number;
  readonly graphicsStarted: number;
  readonly graphicsCpuStarted: number;
}
interface StartedCall {
  readonly site: CallSite;
  readonly value: unknown;
  readonly failed: boolean;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) return false;
  const then: unknown = Reflect.get(value, "then");
  return typeof then === "function";
}

/** The guest PC a tail call continues at, or 0 for any other result. */
function jumpTarget(value: unknown): number {
  return typeof value === "object" && value !== null && "jump" in value
    ? registerValue(value.jump)
    : 0;
}

function isPoll(value: unknown): value is WaitPoll {
  return typeof value === "function";
}

const exit = (value: number): StepResult => ({ done: true, value, exits: true });

/** Runs host imports at their gates and turns their results into the guest's next step. */
export class HostCalls {
  signals: Pick<SignalDelivery, "waiting" | "begin" | "retrying" | "called" | "fault"> | undefined;
  /** The gate the last trap stopped at. */
  pending = 0;
  /** When the running slice of translated code began. */
  sliceStarted = 0;
  /** An import translated code started in place but that did not complete there; the runner finishes it. */
  #deferred: StartedCall | undefined;
  #count = 0;
  /** Errors the guest's handler had its chance at. */
  readonly #told = new WeakSet<UnmappedAccess>();
  /** The clock as the last graphics call read it when it ended. */
  #graphicsEnded = 0;
  constructor(
    private readonly cpu: GuestCPU,
    private readonly threads: GuestThreads,
    private readonly stubs: ReadonlyMap<number, HostStub>,
    private readonly report: GuestReport,
  ) {}
  /** Completes the import at the pending gate, or the one translated code deferred there. */
  finishPending(): StepResult | Promise<StepResult> {
    const gate = this.pending;
    let started = this.#deferred;
    this.#deferred = undefined;
    if (started?.site.gate !== gate) started = this.#start(gate);
    return this.#finish(started);
  }
  /**
   * Called from translated code at an import gate with its frames still live: plain results and
   * jumps continue there; anything else (a wait, promise or exception) is finished by the runner.
   */
  readonly hostInPlace = (gate: number): number | undefined => {
    const host = this.stubs.get(gate);
    if (!host) return undefined;
    const sampled = ++this.#count % THREAD_TIMING_STRIDE === 0,
      timed = sampled || host.watched > 0,
      begun = timed ? performance.now() : 0;
    try {
      return this.#inPlace(host, gate);
    } finally {
      if (timed) this.#timed(host, begun, sampled);
      else if (host.graphics) this.#endLongSlice(this.#graphicsEnded);
    }
  };
  #timed(host: HostStub, begun: number, sampled: boolean): void {
    const now = performance.now(),
      milliseconds = now - begun;
    if (milliseconds >= SLOW_CALL_MS) host.watched = WATCHED_CALLS;
    else if (host.watched) host.watched--;
    if (sampled) this.report.state.inPlaceMilliseconds += milliseconds * THREAD_TIMING_STRIDE;
    this.#endLongSlice(now);
  }
  #endLongSlice(now: number): void {
    if (now - this.sliceStarted > HOST_SLICE_MS) this.cpu.endSlice?.();
  }
  /** Continues the slice that began at `started`, after slices of its own inside one of its calls. */
  resumeSlice(started: number): void {
    this.sliceStarted = started;
    this.#endLongSlice(performance.now());
  }
  #inPlace(host: HostStub, gate: number): number | undefined {
    const { state } = this.report,
      lr = this.cpu.getReg(Register.Lr);
    this.#enter(host, gate, lr);
    const work = this.#work,
      graphicsStarted = host.graphics ? performance.now() : 0,
      graphicsCpuStarted = host.graphics ? state.guestMilliseconds() : 0;
    let value: unknown,
      failed = false;
    try {
      value = host.fn?.(this.#arguments);
    } catch (error) {
      value = error;
      failed = true;
    }
    const jump = failed ? 0 : jumpTarget(value);
    if (jump) {
      this.#close(host, graphicsStarted, graphicsCpuStarted);
      return jump;
    }
    if (failed || (value !== null && (typeof value === "object" || typeof value === "function"))) {
      const site = { host, gate, lr, work, graphicsStarted, graphicsCpuStarted };
      this.#deferred = { site, value, failed };
      return undefined;
    }
    this.#close(host, graphicsStarted, graphicsCpuStarted);
    this.#store(value);
    return lr;
  }
  /** One accessor for every call: it reads the registers and stack as they are when it is asked. */
  readonly #arguments = (n: number): number => {
    const { cpu } = this;
    return n < Register.Arguments
      ? cpu.getReg(n)
      : read32(cpu, cpu.getReg(Register.Sp) + (n - Register.Arguments) * WORD_BYTES);
  };
  /** Opens a call's bookkeeping. */
  #enter(host: HostStub, gate: number, lr: number): void {
    const { state } = this.report,
      symbol = (host.symbol ??= label(host.binding.name)),
      thread = this.threads.funcs._pthread_self();
    state.recent.record(gate, symbol, lr, thread);
    if (!host.fn)
      throw Error(
        "Missing import " +
          symbol +
          " from " +
          (host.binding.library || "flat namespace") +
          " (guest LR " +
          hex(lr) +
          ")",
      );
    if (this.signals?.retrying) this.signals.called(thread, gate);
    state.calls++;
    host.counter.calls++;
    if (host.active?.thread !== thread) host.active = { name: symbol, thread };
    state.active.push(host.active);
  }
  #start(gate: number): StartedCall {
    const { state } = this.report,
      host = this.stubs.get(gate);
    if (!host) throw Error("Invalid import gate " + hex(gate));
    const lr = this.cpu.getReg(Register.Lr);
    this.#enter(host, gate, lr);
    const site: CallSite = {
      host,
      gate,
      lr,
      work: this.#work,
      graphicsStarted: host.graphics ? performance.now() : 0,
      graphicsCpuStarted: host.graphics ? state.guestMilliseconds() : 0,
    };
    try {
      return { site, value: host.fn?.(this.#arguments), failed: false };
    } catch (error) {
      return { site, value: error, failed: true };
    }
  }
  #finish({ site, value, failed }: StartedCall): StepResult | Promise<StepResult> {
    if (failed) return this.#settle(site, value, true);
    if (isThenable(value))
      return Promise.resolve(value).then(
        (resolved) => this.#settle(site, resolved, false),
        (error: unknown) => this.#settle(site, error, true),
      );
    return this.#settle(site, value, false);
  }
  /** Where the thread goes on, once `wait` is over; a signal may have come before it begins. */
  #resumption(pc: unknown, wait: unknown): StepResult {
    if (wait !== undefined && !isPoll(wait)) throw Error("Invalid host call result");
    const next = registerValue(pc);
    if (!wait || !this.signals?.waiting) return { pc: next, wait };
    const at = this.signals.begin(next, wait);
    return { pc: at.resume, wait: at.wait };
  }
  #settle(site: CallSite, value: unknown, failed: boolean): StepResult {
    const handler = failed && value instanceof UnmappedAccess ? this.#caught(site, value) : 0;
    if (handler) return { pc: handler };
    this.#account(site, value, failed);
    if (value instanceof ThreadExit) return exit(value.value);
    if (typeof value === "object" && value !== null) {
      if (value instanceof GuestLandingPad) return { pc: value.pc, unwind: value };
      if (value instanceof GuestWords) {
        value.words.forEach((word, register) => this.cpu.setReg(register, word));
        return { pc: site.lr };
      }
      if ("exit" in value) throw new GuestExit(registerValue(value.exit));
      if ("resume" in value) return this.#resumption(value.resume, Reflect.get(value, "wait"));
      if ("threadExit" in value) return exit(registerValue(value.threadExit));
      // A resumed import re-enters through its gate with r0 set to the wait's value.
      if ("wait" in value) {
        const again: unknown = Reflect.get(value, "again");
        return this.#resumption(again ? site.gate : site.lr, value.wait);
      }
      if ("jump" in value) return { pc: registerValue(value.jump) };
      throw Error("Invalid host call result");
    }
    this.#store(value);
    return { pc: site.lr };
  }
  /** What the guest has done so far, to tell whether any of its code ran meanwhile. */
  get #work(): number {
    const { calls, cpuSlices } = this.report.state;
    return calls + cpuSlices;
  }
  /** Where the guest handles the bad pointer a host function was given, as if the fault came at its gate; or 0. */
  #caught({ host, gate, lr, work, ...started }: CallSite, error: UnmappedAccess): number {
    // An error that ended a call the guest made from a callback ends the call around it as well.
    if (this.#told.has(error)) return 0;
    this.#told.add(error);
    this.cpu.setReg(Register.Lr, lr);
    const again = work === this.#work,
      access = { address: error.faultAddress, access: error.kind };
    const handler = this.signals?.fault(gate, access, again ? undefined : error);
    if (!handler) return 0;
    this.#leave(host, started.graphicsStarted, started.graphicsCpuStarted);
    return handler;
  }
  /** Closes the call's bookkeeping; a failure other than a transfer of the guest's is the run's fault. */
  #account(site: CallSite, value: unknown, failed: boolean): void {
    const { host, graphicsStarted, graphicsCpuStarted } = site;
    if (!failed || value instanceof GuestLandingPad || value instanceof ThreadExit) {
      this.#close(host, graphicsStarted, graphicsCpuStarted);
      return;
    }
    try {
      this.report.captureFault(value);
      throw value;
    } finally {
      this.#leave(host, graphicsStarted, graphicsCpuStarted);
    }
  }
  #close(host: HostStub, graphicsStarted: number, graphicsCpuStarted: number): void {
    const { report } = this,
      { render } = report.state;
    this.#leave(host, graphicsStarted, graphicsCpuStarted);
    if (host.symbol === "_glClear") {
      render.clearCalls++;
      report.onRender();
    } else if (DRAW_CALLS.has(host.symbol ?? "")) {
      render.drawCalls++;
      report.onRender();
    }
  }
  #leave(host: HostStub, graphicsStarted: number, graphicsCpuStarted: number): void {
    const { state } = this.report;
    if (host.graphics) {
      this.#graphicsEnded = performance.now();
      const duration = Math.max(
        0,
        this.#graphicsEnded - graphicsStarted - (state.guestMilliseconds() - graphicsCpuStarted),
      );
      state.graphicsMilliseconds += duration;
      state.graphicsMetrics.record(host.symbol ?? "", duration);
    }
    state.active.pop();
  }
  /** A plain result goes into r0, or r0 and r1 for a 64-bit one. */
  #store(value: unknown): void {
    const { cpu } = this;
    if (typeof value === "bigint") {
      cpu.setReg(0, Number(value & LOW_WORD));
      cpu.setReg(Register.High, Number((value >> HIGH_WORD_SHIFT) & LOW_WORD));
    } else if (value !== undefined) cpu.setReg(0, registerValue(value));
  }
}
