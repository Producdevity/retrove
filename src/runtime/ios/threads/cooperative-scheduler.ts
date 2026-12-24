import { CROSS_THREAD_EXCEPTION, type RemoteService } from "./remote-service";
import { Scheduling } from "./scheduling";
import type { ThreadControl } from "./thread-control";
import type { ThreadExits } from "./thread-exit";
import { programCounter, setProgramCounter, type ThreadRegisters } from "./thread-registers";
import type { ThreadTable } from "./thread-table";
import type { ThreadTurns } from "./thread-turns";
import {
  registerValue,
  type NestedCall,
  type SpawnedThread,
  type Step,
  type ThreadCpu,
} from "./thread-types";

// With block scheduling the turn limit only keeps the page responsive when a thread
// computes for a long time without blocking.
const SLICE_STEPS = 8,
  TURN_LIMIT_MS = 8,
  CLOCK_STRIDE = 32;

/** How the cooperative scheduler ended each thread's turns. */
export interface SchedulerTurns {
  scheduling: Scheduling;
  turns: number;
  blocked: number;
  sliced: number;
  limited: number;
  exited: number;
  budgetSteps: number;
  steps: number;
}

/** Gives each runnable guest-created thread a turn on the main CPU. */
export class CooperativeScheduler {
  readonly turns: SchedulerTurns;
  readonly #blockDriven: boolean;
  constructor(
    private readonly cpu: ThreadCpu,
    private readonly table: ThreadTable,
    private readonly exits: ThreadExits,
    private readonly registers: ThreadRegisters,
    private readonly control: ThreadControl,
    private readonly pausing: ThreadTurns,
    private readonly remote: RemoteService,
    scheduling: Scheduling,
  ) {
    this.#blockDriven = scheduling === Scheduling.Blocks;
    this.turns = {
      scheduling,
      turns: 0,
      blocked: 0,
      sliced: 0,
      limited: 0,
      exited: 0,
      budgetSteps: 0,
      steps: 0,
    };
  }
  #runnable(t: SpawnedThread): boolean {
    if (t.running || t.remote || this.control.holds(t)) return false;
    return !t.done || this.pausing.paused(t);
  }
  #idle(): SpawnedThread[] {
    return [...this.table.workers.values()].filter((t) => !t.urgent && this.#runnable(t));
  }
  /** Whether other threads have anything to do. */
  readonly ready = (): boolean => this.remote.remote !== undefined || this.#first() !== undefined;
  /** `GuestThreads.idle`. The answers can end the wait of an urgent thread, which `wakesAt` then tells. */
  readonly idle = <T>(promise: Promise<T>, served?: () => void): Promise<T> => {
    const { remote, service } = this.remote;
    if (!remote) return promise;
    if (!served) return remote.idle(promise, service);
    return remote.idle(promise, async () => {
      await service();
      this.#next(true);
      served();
    });
  };
  /** The first thread that can run, an urgent one if there is any. */
  #first(): SpawnedThread | undefined {
    if (!this.table.workers.size) return undefined;
    return this.#next(true) ?? this.#next(false);
  }
  #next(urgent: boolean): SpawnedThread | undefined {
    for (const t of this.table.workers.values())
      if (t.urgent === urgent && this.#runnable(t) && this.#awake(t)) return t;
    return undefined;
  }
  /** Gives every thread that can run a turn; undefined when there is none. */
  readonly advance = (step: Step, nested: NestedCall, budgetMs = 0): Promise<void> | undefined => {
    const serving = this.remote.remote && this.remote.service();
    if (serving) return serving.then(() => this.#advance(step, nested, budgetMs));
    return this.#advance(step, nested, budgetMs);
  };
  #advance(step: Step, nested: NestedCall, budgetMs: number): Promise<void> | undefined {
    const first = this.#first();
    return first && this.#rounds(first, step, nested, budgetMs);
  }
  /**
   * Each runnable thread gets a turn, from `first` on, which was found awake. The idle application
   * loop can spend its remaining time on further rounds without polling blocked threads.
   */
  async #rounds(
    first: SpawnedThread,
    step: Step,
    nested: NestedCall,
    budgetMs: number,
  ): Promise<void> {
    const { table } = this;
    const deadline = performance.now() + budgetMs;
    const outer = table.current,
      unpark = this.registers.park();
    let batch = this.#idle();
    batch.splice(0, batch.indexOf(first));
    try {
      let progressed = await this.#hurry(step, nested);
      do {
        for (const t of batch) {
          if (!this.#can(t)) continue;
          await this.#turn(t, step, nested);
          await this.#hurry(step, nested);
          progressed = true;
        }
        if (!progressed || performance.now() >= deadline) break;
        progressed = false;
        batch = this.#idle();
      } while (batch.length);
    } finally {
      table.current = outer;
      unpark();
    }
  }
  /** Gives each urgent thread that can run a turn. */
  async #hurry(step: Step, nested: NestedCall): Promise<boolean> {
    let progressed = false;
    for (const t of [...this.table.workers.values()].filter(({ urgent }) => urgent)) {
      if (!this.#can(t)) continue;
      await this.#turn(t, step, nested);
      progressed = true;
    }
    return progressed;
  }
  /** Whether the thread is still there and can go on now. A wait that ended stays so. */
  #can(t: SpawnedThread): boolean {
    return this.#runnable(t) && this.table.workers.has(t.id) && this.#awake(t);
  }
  /** Polls what the thread waits for; false while that has no value yet. */
  #awake(t: SpawnedThread): boolean {
    if (!t.wait) return true;
    const result = this.table.poll(t);
    if (result === undefined) return false;
    t.resume = registerValue(result);
    return true;
  }
  async #turn(t: SpawnedThread, step: Step, nested: NestedCall): Promise<void> {
    const { pausing } = this;
    this.table.current = t;
    this.turns.turns++;
    if (pausing.paused(t)) {
      await pausing.resume(t);
      return;
    }
    this.registers.enter(t);
    await pausing.start(t, () => this.#slices(t, step, nested));
  }
  /** Runs the thread until its turn is over and keeps its registers. */
  async #slices(t: SpawnedThread, step: Step, nested: NestedCall): Promise<void> {
    const { turns, cpu } = this;
    const turnEnd = this.#blockDriven ? performance.now() + TURN_LIMIT_MS : 0;
    for (let i = 1; ; i++) {
      const pending = step(t.pc);
      const result = pending instanceof Promise ? await pending : pending;
      turns.steps++;
      if (result.done) {
        turns.exited++;
        await this.exits.finish(t, result.value, nested);
        break;
      }
      if (result.unwind && result.unwind.thread !== t.id) throw Error(CROSS_THREAD_EXCEPTION);
      t.pc = result.unwind ? result.unwind.restore(cpu) : result.pc;
      t.wait = result.wait;
      // Worker threads wait on their host calls; answer them between this thread's slices.
      if (this.remote.remote?.pending()) {
        setProgramCounter(cpu, t.pc);
        await this.control.aside(this.remote.service);
        t.pc = programCounter(cpu);
      }
      if (this.control.holds(t)) break;
      if (result.wait) {
        turns.blocked++;
        break;
      }
      if (result.budget) turns.budgetSteps++;
      if (!this.#blockDriven) {
        if (result.budget || i >= SLICE_STEPS) {
          turns.sliced++;
          break;
        }
      } else if ((result.budget || i % CLOCK_STRIDE === 0) && performance.now() >= turnEnd) {
        turns.limited++;
        break;
      }
    }
    this.registers.leave(t);
  }
}
