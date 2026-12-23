import type { GraphicsLink } from "../../graphics/remote/graphics-link";
import { GuestState } from "../own/guest-state";
import type { GuestPages } from "../translation/guest-pages";
import { StateBytes, stateLayout } from "../translation/layout";
import { MaxWorkerThreads, ThreadChannel } from "./channel";
import { startGraphics, type GraphicsOptions } from "./graphics-start";
import { HeapReserve, type CacheHeap } from "./heap-cache";
import type { ModuleRegistry } from "./module-registry";
import { Placement, type ThreadCandidate } from "./placement";
import {
  ExecutionMessage,
  isFailedMessage,
  isWakeMessage,
  type ExecutionPort,
  type TrapRange,
} from "./protocol";
import { RemoteThread, type WorkerCpu } from "./remote-thread";
import { translatedReply, UNREADABLE_TRANSLATION } from "./worker-translation";
import { workerTranslationEnabled } from "../translation/settings";
import {
  addThread,
  emptyTotals,
  meanRoundTripUs,
  type Totals,
  type WorkerThreadStatistics,
} from "./worker-statistics";

export type { WorkerThreadStatistics };

const Register = { SP: 13, LR: 14 } as const;
const GENERAL_REGISTERS = 13;
/** Longest idle wait before the doorbell is checked again (a missed wakeup costs at most this). */
const IDLE_WAIT_MS = 50;
/** A thread leaves its slice at the next loop head or function entry, normally within microseconds. */
const SETTLE_MS = 4;

export interface ThreadStart extends ThreadCandidate {
  readonly sp: number;
  /** Guest thread pointer (TPIDRURO). */
  readonly pointer: number;
  readonly returnAddress: number;
  /** Held until the main thread releases it. */
  readonly suspended?: boolean;
}
export interface WorkerThreadOptions {
  /** Overrides the app profile's placement (tests and experiments); `true` means any worker. */
  readonly place: ((thread: ThreadCandidate) => boolean | Placement) | undefined;
  readonly spawn: () => ExecutionPort;
}
function browserWorker(): ExecutionPort {
  const worker = new Worker(new URL("./execution-worker.ts", import.meta.url), { type: "module" });
  return {
    post: (message, transfer = []) => {
      worker.postMessage(message, transfer);
    },
    listen: (handler) => {
      worker.addEventListener("message", (event: MessageEvent<unknown>) => {
        handler(event.data);
      });
      worker.addEventListener("messageerror", () => {
        handler(UNREADABLE_TRANSLATION);
      });
      worker.addEventListener("error", (event) => {
        handler({ type: ExecutionMessage.Failed, message: event.message });
      });
    },
    terminate: () => {
      worker.terminate();
    },
  };
}
let configured: WorkerThreadOptions = { place: undefined, spawn: browserWorker };
export function configureWorkerThreads(options: Partial<WorkerThreadOptions>): void {
  configured = { ...configured, ...options };
}
interface ExecutionWorker {
  readonly port: ExecutionPort;
  thread: RemoteThread | undefined;
  /** The running thread's heap cache. */
  reserve: HeapReserve | undefined;
  readonly listeners: ((message: unknown) => void)[];
}

/**
 * Guest threads on execution workers. Each worker owns one state block in the arena's state page
 * after the main thread's, which guest code cannot address, and runs one thread at a time.
 */
export class WorkerThreads {
  readonly #workers: (ExecutionWorker | undefined)[] = [];
  readonly #finished: Totals = emptyTotals();
  readonly #graphicsThreads: number[] = [];
  #seen = 0;
  /** Idle waits that a worker's wake message ends. */
  readonly #wakers = new Set<() => void>();
  #graphics: { readonly index: number; readonly link: GraphicsLink } | undefined;
  /** The app profile's placement; nothing is placed without one. */
  placement: (thread: ThreadCandidate) => Placement = () => Placement.Cooperative;
  /** The EAGL rendering API and context of the guest thread the main thread runs host calls for. */
  graphicsState: (() => readonly [number, number]) | undefined;
  /** Import gates whose symbols workers answer themselves (`LOCAL_IMPORT_NAMES`). */
  localGates: () => readonly (readonly [number, string])[] = () => [];
  /** The guest heap that worker threads' heap caches draw on; without it they forward allocations. */
  heap: CacheHeap | undefined;
  readonly #translates = workerTranslationEnabled();
  constructor(
    private readonly cpu: WorkerCpu & { readonly traps: readonly TrapRange[] },
    private readonly registry: ModuleRegistry,
    private readonly memory: WebAssembly.Memory,
    private readonly pages: Pick<GuestPages, "arena" | "region" | "mappedPages">,
  ) {}
  get graphics(): GraphicsLink | undefined {
    return this.#graphics?.link;
  }
  #placementOf(start: ThreadStart): Placement {
    const placed = configured.place ? configured.place(start) : this.placement(start);
    if (typeof placed !== "boolean") return placed;
    return placed ? Placement.Worker : Placement.Cooperative;
  }
  /** A free worker for `placement`, or -1; the graphics worker only takes graphics threads. */
  #slot(placement: Placement): number {
    const graphics = this.#graphics?.index;
    if (placement === Placement.Graphics)
      return graphics !== undefined && !this.#workers[graphics]?.thread ? graphics : -1;
    let index = this.#workers.findIndex((worker, at) => at !== graphics && !worker?.thread);
    if (index < 0) index = this.#workers.length;
    return index < MaxWorkerThreads ? index : -1;
  }
  /** Starts the thread on a free worker when its placement asks for one; undefined keeps it cooperative. */
  place(start: ThreadStart): RemoteThread | undefined {
    const placement = this.#placementOf(start);
    if (placement === Placement.Cooperative) return undefined;
    const index = this.#slot(placement);
    if (index < 0) return undefined;
    if (placement === Placement.Graphics) this.#graphicsThreads.push(start.id);
    const worker = this.#workers[index] ?? this.#spawn(index),
      base = this.#initialize(index, start),
      channel = new ThreadChannel(this.registry.control);
    channel.park.pc = start.pc;
    if (start.suspended) channel.park.hold();
    const thread = new RemoteThread(
      this.cpu,
      this.registry,
      worker.port,
      channel,
      base,
      () => this.#release(index),
      () => this.graphicsState?.(),
      this.#translates,
    );
    worker.thread = thread;
    worker.reserve = this.heap && new HeapReserve(this.heap);
    worker.reserve?.service();
    const { arena, mask, index: code, foreign } = this.cpu.layout,
      retired = this.registry.control.retired.start(index);
    worker.port.post({
      type: ExecutionMessage.Start,
      memory: this.memory,
      control: this.registry.control.buffer,
      channel: channel.buffer,
      worker: index,
      state: base,
      pc: start.pc,
      until: start.returnAddress,
      traps: this.cpu.traps,
      layout: foreign ? { arena, mask, index: code, foreign } : { arena, mask, index: code },
      mapped: this.pages.mappedPages,
      thread: start.id,
      imports: this.localGates(),
      timeOrigin: performance.timeOrigin,
      preempt: this.cpu.layout.budget,
      retired,
      ...(worker.reserve ? { heap: worker.reserve.buffer } : {}),
    });
    return thread;
  }
  /** Moves the WebGL context to a worker of its own, which graphics threads then run on. */
  async startGraphics(options: GraphicsOptions): Promise<GraphicsLink> {
    const index = this.#slot(Placement.Worker);
    if (index < 0) throw new Error("No execution worker is free for graphics.");
    const worker = this.#spawn(index),
      { arena, mask } = this.cpu.layout;
    const link = await startGraphics(
      worker.port,
      (handler) => worker.listeners.push(handler),
      { memory: this.memory, control: this.registry.control.buffer, arena, mask },
      options,
      () => {
        const thread = this.#workers[index]?.thread;
        thread?.channel.signal();
        thread?.preempt();
      },
    );
    this.#graphics = { index, link };
    return link;
  }
  /** Frees what worker threads queued and tops their heap caches up; never waits. */
  serviceHeap(): void {
    for (const worker of this.#workers) worker?.reserve?.service();
  }
  /** Answers the GL owner's guest heap requests. */
  serviceGraphics(): void {
    const link = this.#graphics?.link;
    if (link) while (link.serve());
  }
  /** Waits briefly until a held thread stands still; false when it takes longer than that. */
  settle(thread: RemoteThread): boolean {
    for (const deadline = performance.now() + SETTLE_MS; !thread.stopped;) {
      if (performance.now() >= deadline) return false;
      // A slice that began meanwhile has a new budget; a call in place may need the heap.
      thread.preempt();
      this.serviceGraphics();
      this.serviceHeap();
    }
    return true;
  }
  #spawn(index: number): ExecutionWorker {
    const worker: ExecutionWorker = {
      port: configured.spawn(),
      thread: undefined,
      reserve: undefined,
      listeners: [],
    };
    worker.port.listen((message) => {
      if (isWakeMessage(message)) {
        for (const woken of this.#wakers) woken();
        return;
      }
      const translated = translatedReply(message);
      if (translated) {
        worker.thread?.listen(translated);
        // Services that saw the worker's ring before this message arrived look again.
        this.registry.control.ring();
        for (const woken of this.#wakers) woken();
        return;
      }
      if (isFailedMessage(message)) worker.thread?.listen(message);
      for (const listener of worker.listeners) listener(message);
    });
    this.#workers[index] = worker;
    return worker;
  }
  /** Writes the thread's first registers into its state block. */
  #initialize(index: number, start: ThreadStart): number {
    const base = this.pages.arena + this.pages.region.state + StateBytes * (index + 1),
      L = stateLayout(base, this.cpu.layout, this.cpu.layout.index),
      view = this.cpu.view;
    new Uint8Array(view.buffer, base, StateBytes).fill(0);
    const state = new GuestState(
      () => L,
      () => view,
    );
    for (let register = 0; register < GENERAL_REGISTERS; register++)
      state.set(register, start.args[register] ?? 0);
    state.set(Register.SP, start.sp);
    state.set(Register.LR, start.returnAddress);
    state.threadPointer = start.pointer;
    return base;
  }
  #release(index: number): void {
    const worker = this.#workers[index],
      thread = worker?.thread;
    if (!worker || !thread) return;
    addThread(this.#finished, thread, worker.reserve);
    worker.reserve?.reclaim();
    worker.thread = undefined;
    worker.reserve = undefined;
    this.registry.control.retired.stop(index);
  }
  /** Whether a worker is translating code whose module has not reached the main thread yet. */
  get translating(): boolean {
    return this.#workers.some((worker) => worker?.thread?.translating);
  }
  /** Whether a worker posted a request since `acknowledge`. */
  pending(): boolean {
    return this.registry.control.doorbell !== this.#seen;
  }
  /** Call before scanning the threads for requests, so later ones ring again. */
  acknowledge(): void {
    this.#seen = this.registry.control.doorbell;
  }
  /** Waits for `promise`, running `service` whenever a worker rings meanwhile. */
  async idle<T>(promise: Promise<T>, service: () => Promise<void>): Promise<T> {
    let settled = false;
    const done = promise.finally(() => {
      settled = true;
    });
    const control = this.registry.control;
    while (!settled) {
      const before = control.doorbell;
      if (before !== this.#seen) await service();
      if (settled || control.doorbell !== before) continue;
      let woken = (): void => {};
      const rung = new Promise<void>((resolve) => {
        woken = resolve;
      });
      this.#wakers.add(woken);
      control.sleep();
      try {
        if (control.doorbell === before)
          await Promise.race([done, rung, control.changed(before, IDLE_WAIT_MS)]);
      } finally {
        control.awake();
        this.#wakers.delete(woken);
      }
    }
    return done;
  }
  statistics(): WorkerThreadStatistics {
    const totals = { ...this.#finished };
    for (const worker of this.#workers)
      if (worker?.thread) addThread(totals, worker.thread, worker.reserve);
    totals.meanRoundTripUs = meanRoundTripUs(totals);
    const graphics = this.#graphics?.link.statistics();
    return {
      ...totals,
      graphicsThreads: [...this.#graphicsThreads],
      ...(graphics ? { graphics } : {}),
    };
  }
  close(): void {
    this.#workers.forEach((worker, index) => {
      worker?.thread?.channel.stop();
      worker?.port.terminate();
      this.registry.control.leave(index);
    });
    this.#workers.length = 0;
  }
}
