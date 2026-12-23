import type { ThreadRegisters } from "./thread-registers";
import type { SpawnedThread } from "./thread-types";

/** How long a turn lasts in guest code that a host call runs. */
const TURN_MS = 8;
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
  constructor(private readonly registers: ThreadRegisters) {}
  /** Whether a host call of the thread waits, which it may still do as the thread exits. */
  paused(thread: SpawnedThread): boolean {
    return this.#paused.has(thread);
  }
  /** The first end of a wait after `served`, or zero when one of the threads can run now. */
  wakesAt(threads: readonly SpawnedThread[], served: number): number {
    let earliest = Infinity;
    for (const t of threads) {
      const { wait } = t;
      if (!wait && (this.paused(t) || !(t.done || t.remote))) return 0;
      const until = wait?.until ?? Infinity;
      if (until > served && until < earliest) earliest = until;
    }
    return earliest;
  }
  /** When the thread's turn is to end, measured from the first time someone asks. */
  ends(thread: SpawnedThread): number | undefined {
    const turn = this.#turns.get(thread);
    return turn && (turn.ends ??= performance.now() + TURN_MS);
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
      go();
    });
  }
  #take(thread: SpawnedThread): Turn | undefined {
    const turn = this.#turns.get(thread);
    this.#turns.delete(thread);
    return turn;
  }
}
