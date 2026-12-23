import { CROSS_THREAD_EXCEPTION, type Connection, type RemoteService } from "./remote-service";
import { Scheduling } from "./scheduling";
import type { ThreadExits } from "./thread-exit";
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
const CLEARED_REGISTERS = 13;
const Register = { Sp: 13, Lr: 14 } as const;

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
    private readonly remote: RemoteService,
    private readonly pausing: ThreadTurns,
    private readonly returnAddress: number,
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
  /** Gives every thread that can run a turn; undefined when there is none. */
  readonly advance = (step: Step, nested: NestedCall, budgetMs = 0): Promise<void> | undefined => {
    const serving = this.remote.remote && this.remote.service();
    if (serving) return serving.then(() => this.#advance(step, nested, budgetMs));
    return this.#advance(step, nested, budgetMs);
  };
  #advance(step: Step, nested: NestedCall, budgetMs: number): Promise<void> | undefined {
    for (const t of this.table.workers.values())
      if (this.#isIdle(t) && this.#awake(t)) return this.#rounds(t, { step, nested }, budgetMs);
    return undefined;
  }
  readonly #isIdle = (t: SpawnedThread): boolean =>
    !t.running && !t.remote && (!t.done || this.pausing.paused(t));
  /**
   * Each runnable thread gets a turn, from `first` on, which was found awake. The idle application
   * loop can spend its remaining time on further rounds without polling blocked threads.
   */
  async #rounds(first: SpawnedThread, connection: Connection, budgetMs: number): Promise<void> {
    const { cpu, table } = this,
      { workers } = table;
    const deadline = performance.now() + budgetMs;
    const outer = table.current,
      outerState = cpu.saveState();
    let awake: SpawnedThread | undefined = first,
      batch = [...workers.values()].filter(this.#isIdle);
    batch.splice(0, batch.indexOf(first));
    try {
      do {
        let progressed = false;
        for (const t of batch) {
          if (t !== awake && (!this.#isIdle(t) || !workers.has(t.id) || !this.#awake(t))) continue;
          awake = undefined;
          await this.#turn(t, connection);
          progressed = true;
        }
        if (!progressed || performance.now() >= deadline) break;
        batch = [...workers.values()].filter(this.#isIdle);
      } while (batch.length);
    } finally {
      table.current = outer;
      cpu.restoreState(outerState);
      cpu.freeState(outerState);
    }
  }
  /** Polls what the thread waits for; false while that has no value yet. */
  #awake(t: SpawnedThread): boolean {
    const { table, pausing } = this,
      paused = pausing.paused(t);
    if (!t.wait && !paused) return true;
    const outer = table.current;
    table.current = t;
    try {
      if (paused) return pausing.ready(t);
      const result = t.wait?.();
      if (result === undefined) return false;
      t.wait = undefined;
      t.resume = registerValue(result);
      return true;
    } finally {
      table.current = outer;
    }
  }
  async #turn(t: SpawnedThread, { step, nested }: Connection): Promise<void> {
    const { cpu, pausing } = this;
    this.table.current = t;
    t.running = true;
    try {
      if (pausing.paused(t)) {
        this.turns.turns++;
        await pausing.resume(t);
        return;
      }
      this.#enter(t);
      if (t.resume !== undefined) {
        cpu.setReg(0, t.resume);
        t.resume = undefined;
      }
      this.turns.turns++;
      await pausing.start(t, () => this.#slices(t, step, nested));
    } finally {
      t.running = false;
    }
  }
  /** Loads the thread's saved registers, or its start routine's on its first turn. */
  #enter(t: SpawnedThread): void {
    const { cpu } = this;
    if (t.state !== undefined) {
      cpu.restoreState(t.state);
      cpu.freeState(t.state);
      t.state = undefined;
      return;
    }
    cpu.threadPointer = t.pointer;
    for (let i = 0; i < CLEARED_REGISTERS; i++) cpu.setReg(i, 0);
    t.args.forEach((value, i) => cpu.setReg(i, value));
    cpu.setReg(Register.Sp, t.sp);
    cpu.setReg(Register.Lr, this.returnAddress);
  }
  /** Runs the thread until its turn is over and saves its registers. */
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
      if (this.remote.remote?.pending()) await this.remote.service();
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
    if (!t.done) t.state = cpu.saveState();
  }
}
