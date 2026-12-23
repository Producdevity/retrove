import { GuestFetchFault } from "../own/faults";
import type { StateLayout } from "../translation/layout";
import { translatedFault, type MemoryAccess } from "../translation/runner";
import type { ForeignModule } from "../translation/module-installer";
import type { CompiledModule, PlannedCode } from "../translation/tier-options";
import { RequestKind, ResponseKind, type ChannelRequest, type ThreadChannel } from "./channel";
import type { ModuleRegistry } from "./module-registry";
import { ExecutionMessage, isFailedMessage, type ExecutionPort } from "./protocol";
import { Preemption } from "./preemption";
import { stateLayout } from "../translation/layout";
import {
  isTranslatedMessage,
  TranslationMessage,
  type TranslatedMessage,
} from "./worker-translation";

/** What the main thread's CPU does for a guest thread running on an execution worker. */
export interface WorkerCpu {
  readonly layout: StateLayout;
  /** View over the shared guest memory, state blocks included. */
  readonly view: DataView;
  /** Makes sure translated code exists for `pc` (as the CPU's own run loop would); returns its table slot. */
  prepareCode(pc: number, tries: number, missing: boolean, lostIn: number): number;
  /** Whether translated code for `pc` already exists on the main thread. */
  hasCode(pc: number): boolean;
  /** Whether that code is known to run the instruction at `pc`, so a thread that is back there made progress. */
  runsCode(pc: number): boolean;
  /** The job for the worker to translate the code at `pc` itself; undefined when `prepareCode` must. */
  planCode(pc: number): PlannedCode | undefined;
  /** Installs the worker's module for `planned`; its table slot, or undefined when the plan went stale. */
  adoptCode(planned: PlannedCode, foreign: ForeignModule): number | undefined;
  /** Takes the registers of the state block at `base` so host functions read and write them. */
  adoptThread(base: number, pc: number): void;
  /** Copies the registers back to the state block at `base`. */
  returnThread(base: number): void;
}
/** A request the runtime services: a host call at a gate, or the thread returning to its end. */
export interface RemoteRequest {
  readonly exit: boolean;
  readonly pc: number;
  /** Set when the thread stopped at an access nothing is mapped at. */
  readonly fault?: MemoryAccess;
}

const RESULT_REGISTER = 0;
const WORD_BYTES = 4;

/** The main thread's side of one guest thread running on an execution worker. */
export class RemoteThread {
  #failure: Error | undefined;
  /** Main-thread milliseconds spent running this thread's host calls. */
  hostMs = 0;
  codeRequests = 0;
  /** Code requests for code the main thread had already compiled when it took them. */
  compiledCodeRequests = 0;
  /** Code requests that retranslate: a fallback retry or an entry the function had no label for. */
  retranslationCodeRequests = 0;
  /** Main-thread milliseconds spent preparing and sending this thread's code. */
  codeMs = 0;
  /** Code requests the worker translated and compiled itself, and those whose translation failed there. */
  workerTranslations = 0;
  workerTranslationErrors = 0;
  /** The code request the worker is translating, and its reply once it arrived. */
  #translating: { readonly request: ChannelRequest; readonly planned: PlannedCode } | undefined;
  #translated: TranslatedMessage | undefined;
  #entered = 0;
  #preemption: Preemption | undefined;
  /** Times in a row that the code at one PC did not run; the worker cannot tell those from a loop's turns. */
  #failures = 0;
  /** The worker waits for code at an address nothing is mapped at. */
  #lost = false;
  constructor(
    private readonly cpu: WorkerCpu,
    private readonly registry: ModuleRegistry,
    readonly port: ExecutionPort,
    readonly channel: ThreadChannel,
    /** Host address of the thread's state block. */
    readonly base: number,
    private readonly free: () => void,
    /** The thread's EAGL rendering API and context; read when the thread resumes. */
    private readonly graphicsState: () => readonly [number, number] | undefined = () => undefined,
    /** Whether the worker translates the code it asks for (`retrove.workerTranslation`). */
    private readonly translates = false,
  ) {}
  /** Whether the worker is translating code the main thread has not installed yet. */
  get translating(): boolean {
    return this.#translating !== undefined && this.#translated === undefined;
  }
  /** Ends the worker's current slice early so it answers the main thread's request now. */
  preempt(): void {
    this.#preemption ??= new Preemption(
      this.cpu.view.buffer,
      stateLayout(this.base, this.cpu.layout, this.cpu.layout.index).budget,
    );
    this.#preemption.trigger();
  }
  /** Records a failure, or code the worker translated; the next `take` throws or installs it. */
  listen(message: unknown): void {
    if (isFailedMessage(message)) this.#failure = new Error(`Execution worker: ${message.message}`);
    else if (isTranslatedMessage(message) && this.#translating) this.#translated = message;
  }
  /** The waiting host call or exit; code requests are answered here and return undefined. */
  take(): RemoteRequest | undefined {
    if (this.#failure) throw this.#failure;
    if (this.#translated) {
      this.#adopt(this.#translated);
      return undefined;
    }
    const request = this.channel.take();
    if (!request) return undefined;
    // Another thread can have moved the waiting one, to a signal handler for example.
    const { pc } = this.channel.park,
      moved = pc !== request.pc;
    if (request.kind === RequestKind.Code) return this.#codeOrFault(request, moved);
    if (request.kind === RequestKind.Exit) return { exit: true, pc: request.pc };
    if (request.kind !== RequestKind.Fault || moved) return { exit: false, pc };
    const { view, layout } = this.cpu,
      state = stateLayout(this.base, layout, layout.index);
    return { exit: false, pc, fault: translatedFault(view, state, pc) };
  }
  /** Gets the worker its code; a jump to where nothing is mapped is a fault instead. */
  #codeOrFault(request: ChannelRequest, moved: boolean): RemoteRequest | undefined {
    try {
      this.#code(request);
      return undefined;
    } catch (error) {
      if (!(error instanceof GuestFetchFault)) throw error;
      this.#lost = true;
      if (moved) this.resume();
      const { faultAddress } = error;
      return moved
        ? undefined
        : { exit: false, pc: request.pc, fault: { address: faultAddress, access: "fetch" } };
    }
  }
  #code(request: ChannelRequest): void {
    const started = performance.now();
    this.codeRequests++;
    if (request.tries > 0 || request.missing || this.#lostIn) this.retranslationCodeRequests++;
    else if (this.cpu.hasCode(request.pc)) this.compiledCodeRequests++;
    else if (this.translates) {
      const planned = this.cpu.planCode(request.pc);
      if (planned) {
        this.#translating = { request, planned };
        this.port.post({ type: TranslationMessage.Translate, job: planned.job });
        this.codeMs += performance.now() - started;
        return;
      }
    }
    this.#prepare(request, started);
  }
  /** Installs what the worker translated; the main thread translates instead when that failed or went stale. */
  #adopt(message: TranslatedMessage): void {
    const started = performance.now(),
      translating = this.#translating;
    this.#translated = undefined;
    this.#translating = undefined;
    if (!translating) return;
    if ("error" in message) this.workerTranslationErrors++;
    const slot =
      "code" in message ? this.cpu.adoptCode(translating.planned, message.code) : undefined;
    if (slot === undefined) return this.#prepare(translating.request, started);
    this.workerTranslations++;
    this.#send(slot, started);
  }
  #prepare(request: ChannelRequest, started: number): void {
    const { pc, tries, missing } = request;
    if (tries <= 1) this.#failures = 0;
    this.#failures = tries > 0 && !this.cpu.runsCode(pc) ? this.#failures + 1 : 0;
    this.#send(this.cpu.prepareCode(pc, this.#failures, missing, this.#lostIn), started);
  }
  /** The function the waiting worker left at an instruction it does not translate, or 0; see `StateLayout`. */
  get #lostIn(): number {
    const { view, layout } = this.cpu;
    return view.getUint32(stateLayout(this.base, layout, layout.index).lostIn, true);
  }
  #send(slot: number, started: number): void {
    const compiled = this.registry.at(slot);
    if (!compiled) throw new Error(`No compiled module for table slot ${slot}.`);
    this.#answerCode(compiled);
    this.codeMs += performance.now() - started;
  }
  #answerCode(compiled: CompiledModule | undefined): void {
    this.channel.respond(ResponseKind.Code);
    this.port.post({
      type: ExecutionMessage.Code,
      generation: this.registry.control.generation,
      ...(compiled && { compiled }),
      index: this.cpu.layout.index,
    });
  }
  /** Loads the thread's registers into the CPU for the host function. */
  enter(pc: number): void {
    this.#entered = performance.now();
    this.cpu.adoptThread(this.base, pc);
  }
  /** Stores the CPU's registers back into the thread's state block; it goes on at `pc`. */
  leave(pc: number): void {
    this.cpu.returnThread(this.base);
    this.channel.park.pc = pc;
    this.hostMs += performance.now() - this.#entered;
  }
  /** Whether the thread stands still, with its registers in the state block. */
  get stopped(): boolean {
    return this.channel.park.stopped;
  }
  /** Stops the thread at the next point where its registers are complete, and keeps it there. */
  hold(): void {
    this.channel.park.hold();
    this.preempt();
  }
  release(): void {
    this.channel.park.release();
    this.channel.signal();
    // Its requests were left unanswered meanwhile.
    this.registry.control.ring();
  }
  /** Runs `body` with the stopped thread's registers in the CPU, and keeps them and the PC it leaves. */
  visit<T>(body: () => T, programCounter: () => number): T {
    const { park } = this.channel;
    this.cpu.adoptThread(this.base, park.pc);
    const result = body();
    this.cpu.returnThread(this.base);
    park.pc = programCounter();
    return result;
  }
  /** Lets the worker continue, with r0 set when a blocking call finished. */
  resume(result?: number): void {
    if (result !== undefined)
      this.cpu.view.setUint32(this.base + WORD_BYTES * RESULT_REGISTER, result >>> 0, true);
    const graphics = this.graphicsState();
    if (graphics) this.channel.setGraphicsState(...graphics);
    if (!this.#lost) {
      this.channel.respond(ResponseKind.Resume);
      return;
    }
    this.#lost = false;
    this.#answerCode(undefined);
  }
  /** Ends the thread on the worker and frees its state block. */
  finish(): void {
    this.channel.respond(ResponseKind.Finish);
    this.free();
  }
}
