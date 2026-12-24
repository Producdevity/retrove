import { Scheduling } from "./scheduling";
import type { ThreadRegisters } from "./thread-registers";
import type { SpawnedThread } from "./thread-types";

/** How long a turn lasts at most in guest code that a host call runs. */
const TURN_MS = 8;
/** The same for an urgent thread, which others cannot interrupt before. */
const URGENT_TURN_MS = 20;
interface Turn {
  readonly end: () => void;
  readonly fail: (error: unknown) => void;
  ends?: number;
}

/**
 * The turns of guest-created threads. A host call may wait in guest code it called back, far from
 * the scheduler: its turn then ends with the host call paused, so that all other threads go on,
 * the main one below the scheduler as well.
 */
export class ThreadTurns {
  readonly #turns = new Map<SpawnedThread, Turn>();
  /** What goes on with each paused host call. */
  readonly #paused = new Map<SpawnedThread, () => void>();
  constructor(
    private readonly registers: ThreadRegisters,
    private readonly scheduling: Scheduling,
  ) {}
  /** Whether a host call of the thread waits, which it may still do as the thread exits. */
  paused(thread: SpawnedThread): boolean {
    return this.#paused.has(thread);
  }
  /** The first end of a wait of the threads that are not `held`, or zero when one can run now. */
  wakesAt(
    threads: ReadonlyMap<number, SpawnedThread>,
    held: (thread: SpawnedThread) => boolean,
  ): number {
    let earliest = Infinity;
    if (!threads.size) return earliest;
    for (const t of threads.values()) {
      if (held(t)) continue;
      const { wait } = t;
      if (!wait && (this.paused(t) || !(t.done || t.remote))) return 0;
      const until = wait?.until ?? Infinity;
      // One that went on past its end has something else to wait for.
      if (wait !== t.overdue && until < earliest) earliest = until;
    }
    return earliest;
  }
  /**
   * When the thread's turn is to end, measured from the first time someone asks; zero when it
   * `spent` its instructions, as that ends the turns the scheduler gives.
   */
  ends(thread: SpawnedThread, spent: boolean): number | undefined {
    const { urgent } = thread;
    if (spent && !urgent && this.scheduling === Scheduling.Slices) return 0;
    const turn = this.#turns.get(thread);
    return turn && (turn.ends ??= performance.now() + (urgent ? URGENT_TURN_MS : TURN_MS));
  }
  /** Gives the thread a turn, which lasts until `work` is done or has to wait. */
  start(thread: SpawnedThread, work: () => Promise<void>): Promise<void> {
    return this.#turn(thread, () => {
      work().then(
        () => this.#take(thread)?.end(),
        (error: unknown) => this.#take(thread)?.fail(error),
      );
    });
  }
  /** Goes on with the paused host call, with the thread's registers. */
  resume(thread: SpawnedThread): Promise<void> {
    const go = this.#paused.get(thread);
    if (!go) throw new Error("The thread has no paused host call");
    this.#paused.delete(thread);
    this.registers.enter(thread);
    return this.#turn(thread, go);
  }
  /** Ends the thread's turn; resolves once it has another one, which it gets when `thread.wait` is over. */
  pause(thread: SpawnedThread): Promise<void> {
    return new Promise((go) => {
      this.#paused.set(thread, go);
      this.registers.pause(thread);
      this.#take(thread)?.end();
    });
  }
  #turn(thread: SpawnedThread, go: () => void): Promise<void> {
    return new Promise((end, fail) => {
      this.#turns.set(thread, { end, fail });
      thread.running = true;
      go();
    });
  }
  #take(thread: SpawnedThread): Turn | undefined {
    const turn = this.#turns.get(thread);
    this.#turns.delete(thread);
    thread.running = false;
    return turn;
  }
}
