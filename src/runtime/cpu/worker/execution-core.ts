import { stateLayout, type StateLayout } from "../translation/layout";
import {
  RequestKind,
  ResponseKind,
  ThreadChannel,
  WorkerControl,
  type ChannelRequest,
} from "./channel";
import {
  ExecutionMessage,
  isToWorker,
  type CodeMessage,
  type WorkerPort,
  type StartMessage,
  type TrapRange,
} from "./protocol";
import { WorkerCode } from "./worker-code";
import { LocalHeap } from "./heap-cache";
import { Forward, localImports, type LocalImport } from "./local-imports";
import { HostCalls } from "../translation/host-calls";
import { Preemption } from "./preemption";
import { GuestView } from "../../graphics/remote/guest-view";
import { runWorkerSlice } from "./worker-runner";
import { nextTask } from "./next-task";
import { translateOnWorker, translationRequest, TranslationMessage } from "./worker-translation";
import type { TranslationJob } from "../translation/translation-job";
import type { CallingThread } from "../../graphics/remote/graphics-server";
import type { WorkerGraphics } from "../../graphics/remote/graphics-owner";

/** The GL owner on this worker, if the main thread moved its WebGL context here. */
export interface GraphicsService {
  /** Handles a graphics message; false when the message is not one. */
  receive(message: unknown): boolean;
  readonly owner: WorkerGraphics | undefined;
}

/** Instructions per slice; the worker checks for stop requests and code flushes between slices. */
export const WORKER_SLICE = 65_536;
/** Losses reported per function: several times `PATIENCE`, after which code that does not recover stops asking. */
const MAX_LOSS_REPORTS = 64;
const THUMB_BIT = 1;
const WAKE = { type: ExecutionMessage.Wake } as const;
const WORD_BYTES = 4;
const RESULT_REGISTER = 0;
const Register = { SP: 13, LR: 14 } as const;
const ARGUMENT_REGISTERS = 4;
const LOW_WORD = 0xffff_ffffn;
const HIGH_SHIFT = 32n;

/** The worker's own implementation of each local import gate the main thread listed. */
function gateImports(
  start: StartMessage,
  memory: GuestView,
  control: WorkerControl,
): Map<number, LocalImport> {
  const heap = start.heap && new LocalHeap(start.heap, () => control.ring()),
    table = localImports(memory, { id: start.thread, timeOrigin: start.timeOrigin }, heap),
    gates = new Map<number, LocalImport>();
  for (const [pc, name] of start.imports) {
    const run = table.get(name);
    if (run) gates.set(pc, run);
  }
  return gates;
}

/**
 * Table slots kept beyond the main table's length. The main thread can install modules while this
 * worker runs a slice, and translated code may already reach their slots through the shared index;
 * far more functions than one slice could see installed.
 */
const TABLE_HEADROOM = 65_536;

/** Runs one guest thread on translated code until it returns to `until`, exits or is stopped. */
export class ExecutionThread {
  readonly #channel: ThreadChannel;
  readonly #control: WorkerControl;
  readonly #code: WorkerCode;
  readonly #view: DataView;
  readonly #traps: readonly TrapRange[];
  #layout: StateLayout;
  #codeWaiter: ((message: CodeMessage) => void) | undefined;
  readonly #guest: GuestView;
  readonly #locals: Map<number, LocalImport>;
  readonly #host: HostCalls;
  /** Losses reported for each function start in this generation. */
  readonly #losses = new Map<number, number>();
  /** A GL call started in place that finishes asynchronously; the run loop awaits it at its gate. */
  #pending: { readonly pc: number; readonly next: Promise<number> } | undefined;
  constructor(
    private readonly start: StartMessage,
    private readonly graphics: () => WorkerGraphics | undefined = () => undefined,
    wake?: () => void,
  ) {
    this.#control = new WorkerControl(start.control);
    this.#control.wake = wake;
    this.#channel = new ThreadChannel(this.#control, start.channel);
    this.#view = new DataView(start.memory.buffer);
    this.#traps = start.traps;
    this.#layout = { ...stateLayout(start.state, start.layout, start.layout.index) };
    if (start.layout.foreign) this.#layout = { ...this.#layout, foreign: start.layout.foreign };
    this.#guest = new GuestView(start.memory, start.layout.arena, start.layout.mask);
    this.#locals = gateImports(start, this.#guest, this.#control);
    this.#host = new HostCalls(
      () => this.#view,
      () => this.#layout,
    );
    this.#host.handler = (pc) => this.#inPlace(pc);
    const main = new Preemption(start.memory.buffer, start.preempt);
    this.#channel.preempt = () => {
      main.trigger();
    };
    this.#code = new WorkerCode(
      start.memory,
      () => this.#layout,
      this.#control.generation,
      { slots: this.#control.retired, worker: start.worker, seen: start.retired },
      this.#host.call,
    );
  }
  /** Drops what belongs to code from before the main thread's last flush, and code it replaced since. */
  #renew(): void {
    const { generation } = this.#control;
    if (generation !== this.#code.generation) this.#losses.clear();
    this.#code.renew(generation);
    this.#code.giveUp();
  }
  /** Delivers a code reply from the main thread. */
  receive(message: CodeMessage): void {
    this.#layout = { ...this.#layout, index: message.index };
    if (message.generation === this.#control.generation) {
      if (message.generation !== this.#code.generation) this.#losses.clear();
      this.#code.receive(message);
    }
    this.#channel.answer();
    const waiter = this.#codeWaiter;
    this.#codeWaiter = undefined;
    waiter?.(message);
  }
  /** Translates code this thread asked for, as the main thread planned it, and sends the module back. */
  translate(job: TranslationJob | undefined, port: WorkerPort): void {
    port.post(
      job
        ? translateOnWorker(job, (address) => this.#guest.read32(address))
        : {
            type: TranslationMessage.Translated,
            error: "A malformed translation request arrived.",
          },
    );
    this.#control.ring();
    this.#channel.preempt?.();
  }
  #trapped(pc: number): boolean {
    const address = (pc & ~THUMB_BIT) >>> 0;
    return this.#traps.some((trap) => address >= trap.first && address <= trap.last);
  }
  #request(kind: RequestKind, pc: number, tries = 0, missing = false): ChannelRequest {
    return { kind, pc, tries, missing };
  }
  async #fetch(pc: number, tries: number, missing: boolean): Promise<void> {
    const reply = new Promise<CodeMessage>((resolve) => {
      this.#codeWaiter = resolve;
    });
    const started = performance.now();
    this.#channel.post(this.#request(RequestKind.Code, pc, tries, missing));
    await reply;
    this.#channel.waitedForCode(performance.now() - started);
  }
  /** Whether this worker has an instance of the main thread's translation at `pc`. */
  #ready(pc: number): boolean {
    const entry = this.#code.entry(pc);
    return entry > 0 && this.#code.has(entry - 1);
  }
  /** Runs translated code from `pc`; returns the PC it stopped at and why. */
  #slice(pc: number, budget: number) {
    const worker = this.start.worker,
      started = performance.now();
    this.#code.reserve(this.#control.slots + TABLE_HEADROOM);
    if (!this.#control.enter(worker, this.#code.generation)) return undefined;
    try {
      return runWorkerSlice(this.#code, this.#view, this.#layout, pc, this.start.until, budget);
    } finally {
      this.#control.leave(worker);
      this.#channel.executed(performance.now() - started);
    }
  }
  /** This thread's registers for a GL call it makes on the worker that owns the context. */
  #callingThread(): CallingThread {
    const view = this.#view,
      registers = this.#layout.registers,
      { api, context } = this.#channel.graphicsState;
    return {
      register: (index) => view.getUint32(registers + WORD_BYTES * index, true),
      setResult: (value) =>
        view.setUint32(registers + WORD_BYTES * RESULT_REGISTER, value >>> 0, true),
      api,
      context,
    };
  }
  /** Runs a local import or this worker's own GL call at gate `pc` from inside translated code. */
  #inPlace(pc: number): number | undefined {
    const local = this.#locals.get(pc);
    if (local) return this.#runLocal(local);
    const graphics = this.graphics();
    if (!graphics?.has(pc)) return undefined;
    const next = graphics.local(pc, this.#callingThread());
    if (typeof next === "number") return next;
    this.#pending = { pc, next };
    return undefined;
  }
  #runLocal(local: LocalImport): number | undefined {
    const view = this.#view,
      registers = this.#layout.registers;
    const register = (n: number) => view.getUint32(registers + WORD_BYTES * n, true);
    const value = local((n) =>
      n < ARGUMENT_REGISTERS
        ? register(n)
        : this.#guest.read32(register(Register.SP) + WORD_BYTES * (n - ARGUMENT_REGISTERS)),
    );
    if (value === Forward) return undefined;
    if (typeof value === "bigint") {
      view.setUint32(registers, Number(value & LOW_WORD), true);
      view.setUint32(registers + WORD_BYTES, Number((value >> HIGH_SHIFT) & LOW_WORD), true);
    } else if (value !== undefined) view.setUint32(registers, value >>> 0, true);
    this.#channel.local();
    return register(Register.LR);
  }
  /** Answers the main thread's GL requests; yields when a frame or async GL work waits. */
  async #serveGraphics(graphics: WorkerGraphics): Promise<void> {
    graphics.serve();
    if (graphics.takeFrame() || graphics.asynchronous) await nextTask();
  }
  /** What the thread does whenever it wakes while it waits for the main thread. */
  #wake(graphics: WorkerGraphics | undefined): () => void {
    return () => {
      graphics?.serve();
      this.#code.giveUp();
    };
  }
  /** Runs the host call at gate `pc`; returns where to resume, or undefined when the thread ended. */
  async #hostCall(pc: number, graphics: WorkerGraphics | undefined): Promise<number | undefined> {
    const pending = this.#pending;
    this.#pending = undefined;
    if (pending?.pc === pc) return await pending.next;
    if (graphics?.has(pc)) {
      const next = graphics.local(pc, this.#callingThread());
      return typeof next === "number" ? next : await next;
    }
    const answer = this.#channel.call(
      this.#request(RequestKind.HostCall, pc),
      this.#wake(graphics),
    );
    return answer.result === ResponseKind.Finish ? undefined : answer.pc;
  }
  /** Whether the main thread should hear that `lostIn` left at an instruction it does not translate. */
  #reportsLoss(lostIn: number): boolean {
    const reported = this.#losses.get(lostIn) ?? 0;
    if (!lostIn || reported >= MAX_LOSS_REPORTS) return false;
    this.#losses.set(lostIn, reported + 1);
    return true;
  }
  async run(): Promise<void> {
    let pc = this.start.pc,
      budget = WORKER_SLICE,
      tries = 0,
      missing = false,
      lost = false;
    while (!this.#channel.stopped) {
      const graphics = this.graphics();
      if (graphics) await this.#serveGraphics(graphics);
      if (this.#trapped(pc)) {
        const next = await this.#hostCall(pc, graphics);
        if (next === undefined) return;
        [pc, budget, tries] = [next, WORKER_SLICE, 0];
        continue;
      }
      if ((pc & ~THUMB_BIT) === (this.start.until & ~THUMB_BIT)) {
        this.#channel.call(this.#request(RequestKind.Exit, pc), this.#wake(graphics));
        return;
      }
      this.#renew();
      if (!this.#ready(pc) || tries > 0 || lost) {
        await this.#fetch(pc, tries, missing);
        missing = lost = false;
        // A flush between the request and its reply leaves the slot empty; ask again.
        if (!this.#ready(pc)) continue;
      }
      const result = this.#slice(pc, budget);
      if (!result) continue;
      if (result.reason === "fallback") {
        budget = Math.max(1, this.#view.getInt32(this.#layout.budget, true));
        // The main thread can point the index at a newer module than this worker has; fetching
        // that one is not a retry of code that failed to run.
        tries = result.pc === pc && this.#ready(pc) ? tries + 1 : 0;
        [pc, missing] = [result.pc, result.missing];
        lost = this.#reportsLoss(result.lostIn);
      } else if (result.reason === "budget") [pc, budget, tries] = [result.pc, WORKER_SLICE, 0];
      else pc = result.pc;
    }
  }
}

/** Serves one execution worker: each start message runs a thread; code replies feed the running one. */
export function serveExecution(port: WorkerPort, graphics?: GraphicsService): void {
  let thread: ExecutionThread | undefined;
  port.listen((message) => {
    const request = translationRequest(message);
    if (request) {
      thread?.translate(request.job, port);
      return;
    }
    if (graphics?.receive(message) || !isToWorker(message)) return;
    if (message.type === ExecutionMessage.Code) {
      thread?.receive(message);
      return;
    }
    const current = new ExecutionThread(
      message,
      () => graphics?.owner,
      () => port.post(WAKE),
    );
    thread = current;
    const ended = (): void => {
      // An idle worker keeps no code of its last thread.
      if (thread === current) thread = undefined;
    };
    current
      .run()
      .catch((error: unknown) => {
        port.post({ type: ExecutionMessage.Failed, message: String(error) });
      })
      .finally(ended);
  });
}
