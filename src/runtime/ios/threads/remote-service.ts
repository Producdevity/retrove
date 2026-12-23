import type { RemoteThread } from "../../cpu/worker/remote-thread";
import { nextTask } from "../../cpu/worker/next-task";
import type { WorkerThreads } from "../../cpu/worker/worker-host";
import type { ThreadExits } from "./thread-exit";
import type { ThreadTable } from "./thread-table";
import type { ThreadTurns } from "./thread-turns";
import {
  registerValue,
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
    readonly remote: WorkerThreads | undefined,
    private readonly pausing: ThreadTurns,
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
    const outer = table.current;
    let moved = false;
    if (pausing.paused(t)) {
      let ready = false;
      table.current = t;
      try {
        ready = pausing.ready(t);
      } finally {
        table.current = outer;
      }
      if (ready) await this.#asThread(t, () => pausing.resume(t));
      return ready;
    }
    if (t.wait) {
      table.current = t;
      try {
        const value = t.wait();
        if (value === undefined) return false;
        t.wait = undefined;
        remote.resume(t.pc, registerValue(value));
        moved = true;
      } finally {
        table.current = outer;
      }
    }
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
    request: { readonly pc: number; readonly exit: boolean },
    connected: Connection,
  ): Promise<void> {
    const { cpu } = this;
    remote.enter(request.pc);
    let result: StepResult | Promise<StepResult> = request.exit
      ? { done: true, value: cpu.getReg(0) }
      : connected.step(request.pc);
    if (result instanceof Promise) result = await result;
    if (result.done) {
      await this.exits.finish(t, result.value, connected.nested);
      remote.finish();
      return;
    }
    if (result.unwind && result.unwind.thread !== t.id) throw Error(CROSS_THREAD_EXCEPTION);
    t.pc = result.unwind ? result.unwind.restore(cpu) : result.pc;
    remote.leave();
    if (result.wait) t.wait = result.wait;
    else remote.resume(t.pc);
  }
  /** Lends the CPU to the thread. */
  async #asThread(t: SpawnedThread, turn: () => Promise<void>): Promise<void> {
    const { table, cpu } = this;
    const outer = table.current,
      outerState = cpu.saveState();
    table.current = t;
    try {
      await turn();
    } finally {
      table.current = outer;
      cpu.restoreState(outerState);
      cpu.freeState(outerState);
    }
  }
}
