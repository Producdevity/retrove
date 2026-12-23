import type { RemoteRequest, RemoteThread } from "../../cpu/worker/remote-thread";
import { nextTask } from "../../cpu/worker/next-task";
import type { WorkerThreads } from "../../cpu/worker/worker-host";
import type { ThreadControl } from "./thread-control";
import type { ThreadExits } from "./thread-exit";
import type { ThreadRegisters } from "./thread-registers";
import type { ThreadTable } from "./thread-table";
import type { ThreadTurns } from "./thread-turns";
import {
  registerValue,
  type FaultStep,
  type NestedCall,
  type SpawnedThread,
  type Step,
  type StepResult,
  type ThreadCpu,
} from "./thread-types";

// Bounds the service loop when worker threads keep releasing each other.
const SERVICE_PASSES = 8;
export const CROSS_THREAD_EXCEPTION = "Cross-thread C++ exception";
export interface Connection {
  readonly step: Step;
  readonly nested: NestedCall;
  readonly fault: FaultStep;
}

/**
 * Guest threads on execution workers: their host calls run here, on the main CPU loaded with the
 * thread's registers, exactly as a cooperative thread's would.
 */
export class RemoteService {
  connected: Connection | undefined;
  #servicing = false;
  constructor(
    private readonly cpu: ThreadCpu,
    private readonly table: ThreadTable,
    private readonly exits: ThreadExits,
    private readonly registers: ThreadRegisters,
    private readonly control: ThreadControl,
    private readonly pausing: ThreadTurns,
    readonly remote: WorkerThreads | undefined,
  ) {}
  readonly service = async (): Promise<void> => {
    const { remote, connected } = this;
    // The GL owner's heap requests come from inside one GL call; answer them even mid-service.
    remote?.serviceGraphics();
    remote?.serviceHeap();
    if (!remote || !connected || this.#servicing) return;
    this.#servicing = true;
    try {
      // A module a worker translated arrives as a message: let it in before looking at the threads.
      if (remote.translating) await nextTask();
      // An answered call (a signal, an unlock) can release another worker thread's wait: poll again
      // while anything moved, so that thread does not wait for the next display refresh.
      for (let pass = 0, moved = true; moved && pass < SERVICE_PASSES; pass++) {
        remote.acknowledge();
        moved = false;
        for (const t of [...this.table.workers.values()])
          if (t.remote && this.#alive(t) && (await this.#serviceThread(t, t.remote, connected)))
            moved = true;
      }
    } finally {
      this.#servicing = false;
    }
  };
  #alive(t: SpawnedThread): boolean {
    return !t.done || this.pausing.paused(t);
  }
  /** Whether the thread moved: its wait ended or a request was answered. */
  async #serviceThread(
    t: SpawnedThread,
    remote: RemoteThread,
    connected: Connection,
  ): Promise<boolean> {
    const { table, pausing } = this;
    if (this.control.holds(t)) return false;
    const outer = table.current;
    let moved = false,
      value: unknown;
    if (t.wait) {
      table.current = t;
      try {
        value = t.wait();
        if (value === undefined) return false;
        t.wait = undefined;
      } finally {
        table.current = outer;
      }
      moved = true;
    }
    if (pausing.paused(t)) {
      if (moved) t.resume = registerValue(value);
      await this.#asThread(t, () => pausing.resume(t));
      // One that only gave the others a turn is no reason to look at them again.
      return moved;
    }
    if (moved) remote.resume(registerValue(value));
    const request = remote.take();
    if (!request) return moved;
    await this.#asThread(t, () =>
      pausing.start(t, () => this.#answer(t, remote, request, connected)),
    );
    return true;
  }
  /** Runs the thread's host call on the CPU of the main thread. */
  async #answer(
    t: SpawnedThread,
    remote: RemoteThread,
    request: RemoteRequest,
    connected: Connection,
  ): Promise<void> {
    const { cpu } = this;
    remote.enter(request.pc);
    this.registers.adopted(t);
    let result: StepResult | Promise<StepResult> = request.exit
      ? { done: true, value: cpu.getReg(0) }
      : request.fault
        ? connected.fault(request.pc, request.fault)
        : connected.step(request.pc);
    if (result instanceof Promise) result = await result;
    if (result.done) {
      await this.exits.finish(t, result.value, connected.nested);
      remote.finish();
      return;
    }
    if (result.unwind && result.unwind.thread !== t.id) throw Error(CROSS_THREAD_EXCEPTION);
    t.pc = result.unwind ? result.unwind.restore(cpu) : result.pc;
    remote.leave(t.pc);
    if (result.wait) t.wait = result.wait;
    else remote.resume();
  }
  /** Lends the CPU to the thread. */
  async #asThread(t: SpawnedThread, turn: () => Promise<void>): Promise<void> {
    const { table } = this,
      outer = table.current,
      unpark = this.registers.park();
    table.current = t;
    try {
      await turn();
    } finally {
      table.current = outer;
      unpark();
    }
  }
}
