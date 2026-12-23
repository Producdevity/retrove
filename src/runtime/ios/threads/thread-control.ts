import type { WorkerThreads } from "../../cpu/worker/worker-host";
import type { ThreadRegisters } from "./thread-registers";
import type { ThreadTable } from "./thread-table";
import {
  asWait,
  registerValue,
  type GuestThread,
  type SpawnedThread,
  type ThreadCpu,
  type ThreadWait,
  type WaitPoll,
} from "./thread-types";

/** Adds to a thread's count, and drops it at zero; the new count. */
function count(counts: Map<GuestThread, number>, thread: GuestThread, change: number): number {
  const next = (counts.get(thread) ?? 0) + change;
  if (next > 0) counts.set(thread, next);
  else counts.delete(thread);
  return next;
}

/** Hears of threads that start and end. */
interface ThreadWatcher {
  readonly started: (thread: number, creator: number) => void;
  readonly ended: (thread: number) => void;
}

/** What one guest thread can do to another through Mach: stop it and work on its registers. */
export class ThreadControl {
  readonly #suspended = new Map<GuestThread, number>();
  /** Reasons to keep a worker's thread from running: its suspension, and register accesses. */
  readonly #holds = new Map<GuestThread, number>();
  #watcher: ThreadWatcher | undefined;
  constructor(
    private readonly cpu: ThreadCpu,
    private readonly table: ThreadTable,
    private readonly registers: ThreadRegisters,
    private readonly workers: WorkerThreads | undefined,
  ) {
    table.started = (thread, creator) => this.#watcher?.started(thread, creator);
  }
  watch(watcher: ThreadWatcher): void {
    this.#watcher = watcher;
  }
  /** Keeps a thread's signal mask where setjmp finds it. */
  keepMask(id: number, mask: number): void {
    const thread = this.find(id);
    if (thread) this.table.setMask(thread, mask);
  }
  /** Runs `work` while the current thread stands between two instructions. */
  async aside(work: () => Promise<void> | undefined): Promise<void> {
    const thread = this.current,
      already = thread.between;
    thread.between = true;
    try {
      await work();
    } finally {
      thread.between = already;
    }
  }
  /**
   * Says that a host call of the current thread runs a guest function: neither the wait the call is
   * in nor where the thread stood is the function's. `returned` takes the result afterwards.
   */
  callback(): GuestThread {
    const thread = this.current,
      { wait, between, caller } = thread;
    thread.caller = { wait, between, caller };
    thread.wait = undefined;
    thread.between = false;
    return thread;
  }
  returned(thread: GuestThread): void {
    const { caller } = thread;
    if (!caller) throw new Error("The thread runs no guest function for a host call");
    ({ wait: thread.wait, between: thread.between, caller: thread.caller } = caller);
  }
  /** Ends the waits of calls that run guest functions on the thread, if they can end early, once those returned. */
  interruptCalls(thread: GuestThread, ended = (): void => {}): void {
    for (let call = thread.caller; call; call = call.caller) {
      const interrupted = call.wait?.interrupted;
      if (!interrupted) continue;
      call.wait = () => {
        ended();
        return interrupted();
      };
    }
  }
  /** Whether the thread's PC is its own to change: not in the middle of a host call. */
  interruptible(thread: GuestThread): boolean {
    return thread.between || !this.registers.owns(thread);
  }
  /** The main thread or a guest-created one that has not ended. */
  find(id: number): GuestThread | undefined {
    if (id === this.table.main.id) return this.table.main;
    const thread = this.table.workers.get(id);
    return thread?.done ? undefined : thread;
  }
  /** The thread the guest created last. */
  newest(): GuestThread | undefined {
    return [...this.table.workers.values()].at(-1);
  }
  /** Threads that have not ended, the main one first. */
  live(): GuestThread[] {
    return [this.table.main, ...[...this.table.workers.values()].filter((thread) => !thread.done)];
  }
  /** The thread a pthread_t names, unless it has ended. */
  named(pointer: number): GuestThread | undefined {
    const thread = this.table.named(pointer);
    return thread && this.find(thread.id);
  }
  /** The address of a thread's errno. */
  errno(thread?: GuestThread): number {
    return this.table.errno(thread);
  }
  get current(): GuestThread {
    return this.table.current;
  }
  /** Whether the thread is suspended and must not run now. */
  holds(thread: GuestThread): boolean {
    return this.#suspended.size > 0 && this.#suspended.has(thread);
  }
  suspensions(id: number): number {
    const thread = this.find(id);
    return (thread && this.#suspended.get(thread)) ?? 0;
  }
  /** Ends the thread's wait in a host call, if it is one that can end early. */
  interrupt(thread: GuestThread): void {
    const interrupted = thread.wait?.interrupted;
    if (interrupted) {
      const value = registerValue(interrupted());
      this.registers.access(thread, () => this.cpu.setReg(0, value));
      thread.wait = this.registers.settled(thread);
    }
    this.interruptCalls(thread);
  }
  /** The wait of a thread that goes on with the registers it has by then. */
  settled(thread: GuestThread): WaitPoll {
    return this.registers.settled(thread);
  }
  /** Suspends the thread once more; the result is ready when it stands still. */
  suspend(thread: GuestThread): 0 | ThreadWait {
    if (count(this.#suspended, thread, 1) === 1) this.#hold(thread);
    // A thread that suspends itself returns once another one resumed it.
    if (thread === this.current) return asWait(() => (this.holds(thread) ? undefined : 0));
    return asWait(() => (this.#standsStill(thread) ? 0 : undefined));
  }
  /** False when the thread was not suspended. */
  resume(thread: GuestThread): boolean {
    if (!this.holds(thread)) return false;
    if (count(this.#suspended, thread, -1) === 0) this.#release(thread);
    return true;
  }
  /**
   * Runs `body` with the thread's registers in the CPU, stopping it meanwhile if it is running, and
   * keeps what it changes; `gone` when the thread has ended.
   */
  access<T extends number>(thread: GuestThread, body: () => T, gone: T): T | ThreadWait {
    this.#hold(thread);
    return asWait(() => {
      if (!this.#standsStill(thread)) return undefined;
      try {
        return this.registers.access(thread, body) ?? gone;
      } finally {
        this.#release(thread);
      }
    });
  }
  /** Drops what is known about a thread that ended. */
  forget(id: number): void {
    this.#watcher?.ended(id);
    const thread = this.#spawned(id);
    if (!thread) return;
    this.#suspended.delete(thread);
    this.#holds.delete(thread);
  }
  #spawned(id: number): SpawnedThread | undefined {
    return this.table.workers.get(id);
  }
  #hold(thread: GuestThread): void {
    const remote = this.#spawned(thread.id)?.remote;
    if (remote && count(this.#holds, thread, 1) === 1) remote.hold();
  }
  #release(thread: GuestThread): void {
    const remote = this.#spawned(thread.id)?.remote;
    if (remote && count(this.#holds, thread, -1) === 0) remote.release();
  }
  /** Only a worker's thread can be running while another one asks. */
  #standsStill(thread: GuestThread): boolean {
    const remote = this.#spawned(thread.id)?.remote;
    if (!remote || this.registers.owns(thread) || remote.stopped) return true;
    return this.workers?.settle(remote) ?? true;
  }
}
