import { ExecutionBudget } from "../execution-budget";
import { HostCalls, type HostHandler } from "../translation/host-calls";
import { Gauge, gauges } from "../../diagnostics/gauges";
import { runTranslated, type TranslatedRun } from "../translation/runner";
import { arenaReservation } from "../translation/guest-pages";
import type { StateLayout } from "../translation/layout";
import { codeReclaim, sharedMemoryEnabled, workerThreadsEnabled } from "../translation/settings";
import { TranslatedTier, type PlannedCode } from "../translation/tier";
import type { ForeignModule } from "../translation/module-installer";
import type { TranslationProfile } from "../translation/translation-profile";
import { ArenaHeap, crossOriginIsolation } from "./arena-heap";
import { GuestState, type SavedState } from "./guest-state";
import { GuestMappings, guestRange, type GuestAtomics } from "./guest-mappings";
import { ModuleRegistry } from "../worker/module-registry";
import type { TrapRange } from "../worker/protocol";
import type { WorkerCpu } from "../worker/remote-thread";
import { WorkerThreads } from "../worker/worker-host";

const REGISTERS = 16;
const HEX = 16;
const MAX_BUDGET = 0x7fff_ffff;
const DEFAULT_BUDGET = 100_000;
/** Entries tried for one PC before the instruction there is treated as untranslatable. */
const RETRIES = 2;

export type RunResult =
  | { readonly reason: "until" | "budget"; readonly pc: number }
  | { readonly reason: "trap"; readonly address: number; readonly pc: number };
/** Receives the CPU object the runtime holds (the facade), and the trapped address. */
export type TrapHandler = (cpu: unknown, address: number) => void;
interface Trap {
  readonly first: number;
  readonly last: number;
  readonly fn: TrapHandler;
}
export interface OwnCpuOptions {
  readonly budget?: ExecutionBudget;
  readonly profile?: TranslationProfile | undefined;
  readonly onProfile?: ((profile: TranslationProfile) => void) | undefined;
  readonly cache?: string | undefined;
  readonly codeBudget?: number | undefined;
}
/** Thrown for guest code that neither translates nor has an interpreted fallback. */
export class GuestCodeError extends Error {
  constructor(readonly pc: number) {
    super(`Guest CPU cannot run the instruction at 0x${pc.toString(HEX)}.`);
  }
}
const FETCH_BYTES = 4;
/** An instruction fetch from unmapped memory, reported like the interpreter's memory faults. */
export class GuestFetchFault extends Error {
  readonly faultAccess = "unmapped instruction fetch";
  readonly faultSize = FETCH_BYTES;
  readonly faultAddress: number;
  constructor(readonly pc: number) {
    super(`Guest CPU fault at 0x${pc.toString(HEX)}: Invalid instruction fetch (unmapped)`);
    this.faultAddress = (pc & ~1) >>> 0;
  }
}

/**
 * A guest CPU with no interpreter underneath: every instruction runs as translated Wasm, code is
 * translated on the calling thread the first time it runs, and host traps are dispatched when
 * translated code leaves for a trap address.
 */
export class OwnCpu implements WorkerCpu {
  readonly tier: TranslatedTier;
  /** Guest threads on execution workers; only with shared memory and `retrove.workerThreads=on`. */
  readonly workers: WorkerThreads | undefined;
  /** The object handed to the runtime; trap handlers receive it. */
  facade: object | undefined;
  readonly #state: GuestState;
  readonly #host = new HostCalls(
    () => this.tier.pages.view,
    () => this.tier.layout,
  );
  readonly #memory: GuestMappings;
  readonly #traps: Trap[] = [];
  #executed = 0;
  /** Translated runs on the stack: above zero, a host call runs guest code over live translated frames. */
  #running = 0;
  #closed = false;
  constructor(
    readonly budget: ExecutionBudget = ExecutionBudget.Blocks,
    options: OwnCpuOptions = {},
  ) {
    // Code is translated on first entry, so background ahead-of-time chunks would only cost memory.
    const heap = new ArenaHeap(arenaReservation(), crossOriginIsolation() && sharedMemoryEnabled()),
      modules = heap.shared && workerThreadsEnabled() ? new ModuleRegistry() : undefined;
    // With worker threads, other threads hold instances of every module: a flush stops them all.
    this.tier = new TranslatedTier(heap, {
      ...options,
      ahead: false,
      modules,
      reclaim: modules ? undefined : codeReclaim(),
      host: this.#host.call,
    });
    this.workers =
      modules && new WorkerThreads(this, modules, heap.getTciMemory(), this.tier.pages);
    this.tier.excluded = (pc) => this.#trapAt(pc) !== undefined;
    this.tier.codeOnStack = () => this.#running > 0;
    this.#state = new GuestState(
      () => this.tier.layout,
      () => this.tier.pages.view,
    );
    this.#memory = new GuestMappings(this.tier);
    gauges.read(Gauge.WasmMemoryBytes, () => this.#memory.committedBytes);
    gauges.read(Gauge.GuestMappedBytes, () => this.#memory.mappedBytes);
    gauges.read(Gauge.GuestMappedPeak, () => this.#memory.mappedPeak);
    gauges.read(Gauge.GuestCpuMs, () => this.#executed);
    gauges.read(Gauge.TranslatedFunctions, () => this.tier.statistics.translatedFunctions);
    gauges.read(Gauge.CodeFlushes, () => this.tier.statistics.flushes);
    gauges.read(Gauge.AotPrepared, () => this.tier.statistics.aotPrepared);
    gauges.read(Gauge.AotChunks, () => this.tier.statistics.aotChunks);
  }
  get compiler(): undefined {
    return undefined;
  }
  get translation() {
    return this.tier.statistics;
  }
  /** Runs host imports from inside translated code; see `HostCalls`. */
  set hostHandler(handler: HostHandler | undefined) {
    // Host code reads the PC as the gate, as when the runner calls it.
    this.#host.handler =
      handler &&
      ((pc) => {
        this.#state.pc = pc;
        return handler(pc);
      });
  }
  get mappedBytes(): number {
    return this.#memory.mappedBytes;
  }
  get executedMilliseconds(): number {
    return this.#executed;
  }
  get interpretedMilliseconds(): number {
    return 0;
  }
  /** Guest memory is a shared WebAssembly.Memory that other threads can run translated code on. */
  get sharedMemory(): boolean {
    return this.tier.pages.shared;
  }
  set threadPointer(address: number) {
    this.#state.threadPointer = address;
  }
  map(address: number, size: number, permissions?: number): void {
    this.#memory.map(address, size, permissions);
  }
  unmap(address: number, size: number): void {
    this.#memory.unmap(address, size);
  }
  protect(address: number, size: number, permissions: number): void {
    this.#memory.protect(address, size, permissions);
  }
  write(address: number, bytes: Uint8Array | ArrayLike<number>): void {
    this.#memory.write(address, bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes));
  }
  read(address: number, length: number): Uint8Array {
    return this.#memory.read(address, length);
  }
  read32(address: number): number {
    return this.#memory.read32(address);
  }
  get atomics(): GuestAtomics {
    return this.#memory;
  }
  getReg(register: number): number {
    return this.#state.get(this.#register(register));
  }
  setReg(register: number, value: number): void {
    this.#state.set(this.#register(register), value);
  }
  #register(register: number): number {
    if (!Number.isInteger(register) || register < 0 || register >= REGISTERS)
      throw new RangeError("Expected register r0–r15");
    return register;
  }
  get cpsr(): number {
    return this.#state.cpsr;
  }
  set cpsr(value: number) {
    this.#state.cpsr = value;
  }
  get nextPC(): number {
    return this.#state.pc;
  }
  branch(target: number): void {
    this.#state.pc = guestRange(target, 0) >>> 0;
  }
  trap(address: number, fn: TrapHandler): () => void {
    const pc = (guestRange(address, 0) & ~1) >>> 0;
    return this.trapRange(pc, pc, fn);
  }
  trapRange(first: number, last: number, fn: TrapHandler): () => void {
    guestRange(first, 0);
    guestRange(last, 0);
    if (first > last) throw new TypeError("Invalid trap range or callback");
    const record = { first, last, fn };
    this.#traps.push(record);
    return () => {
      const at = this.#traps.indexOf(record);
      if (at >= 0) this.#traps.splice(at, 1);
    };
  }
  #trapAt(pc: number): Trap | undefined {
    const address = pc & ~1;
    return this.#traps.find((trap) => address >= trap.first && address <= trap.last);
  }
  /**
   * Runs from `startPC` until `until`, a trap, or `count` blocks. With `translatingMs`, a run that
   * translates new code also ends once it has run that long, so the page can draw between
   * translations; running translated code alone is bounded by `count`.
   */
  run(
    startPC = this.nextPC,
    { until = 0, count = DEFAULT_BUDGET, translatingMs = Number.POSITIVE_INFINITY } = {},
  ): RunResult {
    guestRange(startPC, 0);
    guestRange(until, 0);
    if (!Number.isSafeInteger(count) || count <= 0 || count > MAX_BUDGET)
      throw new RangeError("A positive instruction budget is required");
    const before = performance.now();
    try {
      return this.#run(startPC >>> 0, until >>> 0, count, before + translatingMs);
    } finally {
      this.#executed += performance.now() - before;
    }
  }
  #run(start: number, until: number, count: number, translatingUntil: number): RunResult {
    const state = this.#state,
      tier = this.tier;
    let pc = start,
      budget = count,
      tries = 0,
      lostIn = 0;
    for (;;) {
      state.pc = pc;
      const trap = this.#trapAt(pc);
      if (trap) {
        const address = (pc & ~1) >>> 0;
        trap.fn(this.facade ?? this, address);
        return { reason: "trap", address, pc: state.pc };
      }
      if (until && (pc & ~1) === (until & ~1)) return { reason: "until", pc };
      if (!tier.entry(pc) || tries > 0 || lostIn) {
        this.#ensure(pc, tries, lostIn);
        // A retry continues: the next run would start again with no tries counted.
        if (tries === 0 && performance.now() > translatingUntil) return { reason: "budget", pc };
      }
      const result = this.#translated(pc, until, budget);
      if (result.reason !== "fallback") return result;
      budget = Math.max(1, tier.pages.view.getInt32(tier.layout.budget, true));
      tries = result.pc === pc && !this.runsCode(pc) ? tries + 1 : 0;
      ({ pc, lostIn } = result);
    }
  }
  #translated(pc: number, until: number, budget: number): TranslatedRun {
    this.#running++;
    try {
      return runTranslated(this.tier, this.#state, pc, until, budget, this.#host.baseDepth);
    } finally {
      if (!--this.#running) this.tier.sweep();
    }
  }
  /** Translates the code at `pc` on this thread, or throws the fault the run loop would. */
  #ensure(pc: number, tries: number, lostIn: number, forWorker = false): void {
    if (this.tier.pages.word(pc & ~(FETCH_BYTES - 1)) === undefined) throw new GuestFetchFault(pc);
    if (tries >= RETRIES || !this.tier.translateNow(pc, lostIn, forWorker))
      throw new GuestCodeError(pc);
  }
  get layout(): StateLayout {
    return this.tier.layout;
  }
  get view(): DataView {
    return this.tier.pages.view;
  }
  get traps(): readonly TrapRange[] {
    return this.#traps.map(({ first, last }) => ({ first, last }));
  }
  hasCode(pc: number): boolean {
    return this.tier.entry(pc) !== 0;
  }
  runsCode(pc: number): boolean {
    return this.tier.windows.runs(pc);
  }
  /** A worker thread's code miss, handled as this CPU's run loop handles its own, minus the instance. */
  prepareCode(pc: number, tries: number, missing: boolean, lostIn: number): number {
    if (missing) this.tier.discoveredEntry(pc);
    if (!this.tier.entry(pc) || tries > 0 || lostIn) this.#ensure(pc, tries, lostIn, true);
    const entry = this.tier.entry(pc);
    if (!entry) throw new GuestCodeError(pc);
    return entry - 1;
  }
  /** The job for a worker to translate the code at `pc` itself; undefined when `prepareCode` must. */
  planCode(pc: number): PlannedCode | undefined {
    if (this.tier.pages.word(pc & ~(FETCH_BYTES - 1)) === undefined) return undefined;
    return this.tier.planCode(pc);
  }
  /** Installs the module a worker compiled for `planned`; its table slot, or undefined when stale. */
  adoptCode(planned: PlannedCode, foreign: ForeignModule): number | undefined {
    const entry = this.tier.adopt(planned, foreign) ? this.tier.entry(planned.pc) : 0;
    return entry ? entry - 1 : undefined;
  }
  adoptThread(base: number, pc: number): void {
    this.#state.adopt(base, pc);
  }
  returnThread(base: number): void {
    this.#state.copyTo(base);
  }
  saveState(): { translated: SavedState; threadPointer: number } {
    return { translated: this.#state.save(), threadPointer: this.#state.threadPointer };
  }
  restoreState(saved: { readonly translated: SavedState; readonly threadPointer: number }): void {
    this.#state.restore(saved.translated);
    this.#state.threadPointer = saved.threadPointer;
  }
  freeState(): void {}
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.workers?.close();
    this.tier.close();
  }
}
