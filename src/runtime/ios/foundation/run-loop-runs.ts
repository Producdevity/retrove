import { doubleFromBits } from "../abi/scalars";
import { after, type Eventually } from "../libc/files/eventually";
import { endingBy, wallTime } from "../threads/timed-wait";
import { RunLoopMode } from "./ports";
import { RunLoopActivity, type RunLoopObservers } from "./run-loop-observers";
import type { RunLoopSources } from "./run-loop-sources";

/** CFRunLoopRunInMode results. */
export const RunLoopResult = { Finished: 1, Stopped: 2, TimedOut: 3, HandledSource: 4 } as const;
/** CFRunLoopRunInMode registers: the double occupies r1:r2 under the iOS APCS ABI. */
const RunArgument = { Mode: 0, SecondsLow: 1, SecondsHigh: 2, ReturnAfterSource: 3 } as const;
const MILLISECONDS_PER_SECOND = 1000;

type Arguments = (index: number) => number;
export type WaitResult = number | { again: true; wait(): number | undefined };

/** What a poll of a loop found, as bits: a source it handled, and a turn of UIKit. Timers are neither. */
export const Polled = { Source: 1, Refresh: 2 } as const;

/** What a run of a loop has to do besides its CFRunLoopSources and blocks. */
export interface RunLoopWork {
  /** What the loop did, one of `Polled`. */
  poll(loop: number, mode: string): Eventually<number>;
  /** Whether there is something to do now. */
  pending(loop: number, mode: string): boolean;
  /** The performance.now() time the next timer fires; Infinity without one. */
  nextDue(loop: number, mode: string): number;
  /** Whether there is something to wait for. */
  alive(loop: number, mode: string): boolean;
  /** Whether UIKit's observers give each turn of the loop an autorelease pool. */
  pooled(loop: number, mode: string): boolean;
}
export interface RunLoopRunHost {
  readonly work: RunLoopWork;
  readonly sources: RunLoopSources;
  readonly observers: RunLoopObservers;
  text(pointer: number): string;
  currentLoop(): number;
  poolPush(): number;
  poolPop(token: number): Promise<void> | undefined;
}
/** What ends a run besides a stop and an empty mode. */
interface Limits {
  /** The Date.now() time the run ends at. */
  readonly deadline: number;
  /** Whether the run ends once it has handled a source. */
  readonly once: boolean;
  /** Whether a turn of UIKit that ends a wait counts as a source. */
  readonly refreshes?: boolean;
}
/** Whether what a poll found counts as a source, as a turn of UIKit may. */
const counts = (polled: number, refreshes: boolean): boolean =>
  (polled & (refreshes ? Polled.Source | Polled.Refresh : Polled.Source)) !== 0;
const ENDLESS: Limits = { deadline: Infinity, once: false };
interface Run extends Limits {
  readonly loop: number;
  readonly mode: string;
  readonly thread: number;
  stopped: boolean;
  /** Whether the run waits outside of `run`, which its thread is to enter again. */
  parked: boolean;
  pool: number;
}

/** The runs of every run loop, each inside the callbacks of the one before. */
export class RunLoopRuns {
  readonly #active = new Map<number, Run[]>();
  readonly #woken = new Set<number>();
  constructor(private readonly host: RunLoopRunHost) {}

  #innermost(loop: number): Run | undefined {
    return this.#active.get(loop)?.at(-1);
  }
  #begin(
    loop: number,
    thread: number,
    mode: string,
    { deadline, once, refreshes = false }: Limits,
  ): Run {
    const run: Run = {
      deadline,
      once,
      refreshes,
      loop,
      mode,
      thread,
      stopped: false,
      parked: false,
      pool: 0,
    };
    const runs = this.#active.get(loop);
    if (runs) runs.push(run);
    else this.#active.set(loop, [run]);
    return run;
  }
  #end(run: Run): void {
    const runs = this.#active.get(run.loop) ?? [],
      index = runs.indexOf(run);
    if (index >= 0) runs.length = index;
  }
  /** UIKit's own run of the main loop, which goes on when it is asked to stop; returns its end. */
  application(loop: number, thread: number): () => void {
    const run = this.#begin(loop, thread, RunLoopMode.Default, ENDLESS);
    return () => {
      this.#end(run);
    };
  }
  /** Ends the innermost run of the loop; without one there is nothing to stop. */
  stop(loop: number): void {
    const run = this.#innermost(loop);
    if (run) run.stopped = true;
  }
  wake(loop: number): void {
    this.#woken.add(loop);
  }
  /** The mode of the loop's innermost run. */
  mode(loop: number): string | undefined {
    return this.#innermost(loop)?.mode;
  }
  forget(loop: number): void {
    this.#active.delete(loop);
    this.#woken.delete(loop);
  }

  /**
   * One turn of a run, or undefined when the mode has nothing to run. A run that has to wait is
   * entered again through its import with `resume` in r0, finds itself parked and goes on. The
   * steps of a turn make a promise only when one has to wait: games turn an idle loop all the time.
   */
  #run(
    thread: number,
    loop: number,
    resume: number,
    mode: string,
    start: () => Eventually<Limits>,
  ): Eventually<WaitResult | undefined> {
    const last = this.#innermost(loop);
    if (last?.parked && last.thread === thread && last.mode === mode)
      return this.#guard(last, true, resume);
    return after(start(), (limits) =>
      this.#alive(loop, mode)
        ? this.#guard(this.#begin(loop, thread, mode, limits), false, resume)
        : undefined,
    );
  }
  /** An exception leaves the run, and its pool to the pool around it. */
  #guard(run: Run, resumed: boolean, resume: number): Eventually<WaitResult> {
    const failed = (error: unknown): never => {
      this.#end(run);
      throw error;
    };
    try {
      const turning = this.#turn(run, resumed, resume);
      return turning instanceof Promise ? turning.catch(failed) : turning;
    } catch (error) {
      return failed(error);
    }
  }
  #turn(run: Run, resumed: boolean, resume: number): Eventually<WaitResult> {
    const { loop, mode } = run;
    run.parked = false;
    this.#woken.delete(loop);
    const starting = resumed ? this.host.observers.afterWaiting(loop, mode) : this.#enter(run);
    return starting
      ? starting.then(() => this.#work(run, resumed, resume))
      : this.#work(run, resumed, resume);
  }
  #work(run: Run, resumed: boolean, resume: number): Eventually<WaitResult> {
    const handled = this.#handle(run, resumed);
    return handled instanceof Promise
      ? handled.then((source) => this.#finish(run, source, resume))
      : this.#finish(run, handled, resume);
  }
  #finish(run: Run, handled: boolean, resume: number): Eventually<WaitResult> {
    const { loop, mode } = run,
      { observers } = this.host,
      result = this.#result(run, handled);
    const ending =
      result === undefined ? observers.beforeWaiting(loop, mode) : observers.exit(loop, mode);
    return ending
      ? ending.then(() => this.#leave(run, result, resume))
      : this.#leave(run, result, resume);
  }
  /** Empties the turn's pool, then ends the run with its result or parks it. */
  #leave(run: Run, result: number | undefined, resume: number): Eventually<WaitResult> {
    const { pool } = run;
    run.pool = 0;
    const popping = pool ? this.host.poolPop(pool) : undefined,
      pooled = pool !== 0;
    return popping
      ? popping.then(() => this.#settle(run, result, resume, pooled))
      : this.#settle(run, result, resume, pooled);
  }
  #settle(run: Run, result: number | undefined, resume: number, pooled: boolean): WaitResult {
    if (result !== undefined) {
      this.#end(run);
      return result;
    }
    if (pooled) run.pool = this.host.poolPush();
    run.parked = true;
    const until = Math.min(this.host.work.nextDue(run.loop, run.mode), wallTime(run.deadline));
    return {
      again: true,
      wait: endingBy(() => (this.#ready(run) ? resume : undefined), until),
    };
  }
  #enter(run: Run): Promise<void> | undefined {
    const { loop, mode } = run;
    if (this.host.work.pooled(loop, mode)) run.pool = this.host.poolPush();
    return this.host.observers.entry(loop, mode);
  }
  #handle(run: Run, resumed: boolean): Eventually<boolean> {
    if (!run.stopped) return this.#service(run, resumed);
    const performing = resumed ? this.host.observers.performBlocks(run.loop, run.mode) : undefined;
    return performing ? performing.then(() => false) : false;
  }
  /** Fires timers and handles sources and blocks; tells whether there was a source. */
  #service(run: Run, resumed: boolean): Eventually<boolean> {
    const { loop, mode } = run,
      told = this.host.observers.notify(loop, mode, RunLoopActivity.BeforeTimers);
    return told ? told.then(() => this.#poll(run, resumed)) : this.#poll(run, resumed);
  }
  #poll(run: Run, resumed: boolean): Eventually<boolean> {
    const polled = this.host.work.poll(run.loop, run.mode),
      refreshes = Boolean(run.refreshes) && resumed;
    return polled instanceof Promise
      ? polled.then((done) => this.#sources(run, counts(done, refreshes)))
      : this.#sources(run, counts(polled, refreshes));
  }
  #sources(run: Run, handled: boolean): Eventually<boolean> {
    const { loop, mode } = run,
      { observers } = this.host,
      told = observers.notify(loop, mode, RunLoopActivity.BeforeSources),
      performing = told
        ? told.then(() => observers.performBlocks(loop, mode))
        : observers.performBlocks(loop, mode);
    return performing
      ? performing.then(() => this.#perform(run, handled))
      : this.#perform(run, handled);
  }
  #perform(run: Run, handled: boolean): Eventually<boolean> {
    const performed = this.host.sources.perform(run.loop, run.mode, run.once);
    if (performed === false) return handled;
    return after(performed, (source) => {
      const blocks = source ? this.host.observers.performBlocks(run.loop, run.mode) : undefined;
      return blocks ? blocks.then(() => true) : source || handled;
    });
  }
  /** Why the run ends, in the order CFRunLoop looks for a reason; undefined when it goes on. */
  #result(run: Run, handled: boolean): number | undefined {
    if (handled && run.once) return RunLoopResult.HandledSource;
    if (Date.now() >= run.deadline) return RunLoopResult.TimedOut;
    if (run.stopped) return RunLoopResult.Stopped;
    return this.#alive(run.loop, run.mode) ? undefined : RunLoopResult.Finished;
  }
  #alive(loop: number, mode: string): boolean {
    const { observers, work, sources } = this.host;
    return sources.has(loop, mode) || observers.hasBlocks(loop, mode) || work.alive(loop, mode);
  }
  #ready(run: Run): boolean {
    const { loop, mode } = run,
      { work, sources } = this.host;
    return (
      run.stopped ||
      this.#woken.has(loop) ||
      Date.now() >= run.deadline ||
      work.pending(loop, mode) ||
      sources.signaled(loop, mode) ||
      !this.#alive(loop, mode)
    );
  }

  /** CFRunLoopRunInMode. Always a promise, as it ends the slice of a game that polls its loop. */
  async runInMode(thread: number, args: Arguments): Promise<WaitResult> {
    const mode = args(RunArgument.Mode),
      loop = this.host.currentLoop();
    const running = this.#run(thread, loop, mode, this.host.text(mode), () => {
      const duration =
        doubleFromBits(args(RunArgument.SecondsLow), args(RunArgument.SecondsHigh)) *
        MILLISECONDS_PER_SECOND;
      return {
        deadline: Date.now() + (Number.isFinite(duration) ? Math.max(0, duration) : Infinity),
        once: Boolean(args(RunArgument.ReturnAfterSource)),
      };
    });
    const result = running instanceof Promise ? await running : running;
    return result ?? RunLoopResult.Finished;
  }
  /** CFRunLoopRun: turns in the default mode until the loop stops or has nothing to run. */
  async runDefault(thread: number): Promise<WaitResult> {
    const loop = this.host.currentLoop();
    const result = await this.#run(thread, loop, 0, RunLoopMode.Default, () => ENDLESS);
    return typeof result === "object" ? result : 0;
  }
  /** -[NSRunLoop runMode:beforeDate:]: NO when there is nothing to run, YES once a run has ended. */
  async runBefore(
    thread: number,
    loop: number,
    mode: string,
    deadline: () => Promise<number>,
  ): Promise<WaitResult> {
    const result = await this.#run(thread, loop, loop, mode, async () => ({
      deadline: await deadline(),
      once: true,
      refreshes: true,
    }));
    return typeof result === "object" ? result : Number(result !== undefined);
  }
  /** -[NSRunLoop run] and runUntilDate: go on after a stop, until the date or without sources. */
  async runUntil(
    thread: number,
    loop: number,
    deadline: () => Promise<number>,
  ): Promise<WaitResult | undefined> {
    let result: WaitResult | undefined;
    do
      result = await this.#run(thread, loop, loop, RunLoopMode.Default, async () => ({
        deadline: await deadline(),
        once: false,
      }));
    while (result === RunLoopResult.Stopped);
    return typeof result === "object" ? result : undefined;
  }
}
