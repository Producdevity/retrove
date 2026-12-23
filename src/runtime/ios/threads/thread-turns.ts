import type { SpawnedThread, ThreadCpu, WaitPoll } from "./thread-types";

interface Turn {
  readonly end: () => void;
  readonly fail: (error: unknown) => void;
}
interface Pause {
  readonly wait: WaitPoll;
  /** The registers to go on with. */
  readonly state: unknown;
  readonly resume: (value: unknown) => void;
  value?: unknown;
}

/**
 * The turns of guest-created threads. A host call may wait in guest code it called back, far from
 * the scheduler: its turn then ends with the host call paused, so that all other threads go on,
 * the main one below the scheduler as well.
 */
export class ThreadTurns {
  readonly #turns = new Map<SpawnedThread, Turn>();
  readonly #paused = new Map<SpawnedThread, Pause>();
  constructor(private readonly cpu: ThreadCpu) {}
  /** Whether a host call of the thread waits, which it may still do as the thread exits. */
  paused(thread: SpawnedThread): boolean {
    return this.#paused.has(thread);
  }
  /** What the thread waits for, if it does. */
  waiting(thread: SpawnedThread): WaitPoll | undefined {
    return this.#paused.get(thread)?.wait ?? thread.wait;
  }
  /** Whether the paused host call can go on. */
  ready(thread: SpawnedThread): boolean {
    const pause = this.#paused.get(thread);
    if (!pause) return false;
    pause.value = pause.wait();
    return pause.value !== undefined;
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
  /** Goes on with a host call that is ready, with the thread's registers. */
  resume(thread: SpawnedThread): Promise<void> {
    const { cpu } = this,
      pause = this.#paused.get(thread);
    if (!pause) throw new Error("The thread has no paused host call");
    this.#paused.delete(thread);
    cpu.restoreState(pause.state);
    cpu.freeState(pause.state);
    return this.#turn(thread, () => pause.resume(pause.value));
  }
  /** Ends the thread's turn; resolves with the value `wait` gave once it has another one. */
  pause(thread: SpawnedThread, wait: WaitPoll): Promise<unknown> {
    return new Promise((resume) => {
      this.#paused.set(thread, { wait, state: this.cpu.saveState(), resume });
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
