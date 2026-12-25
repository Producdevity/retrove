import { nextTask } from "../../cpu/worker/next-task";
import { programCounter, setProgramCounter } from "../threads/thread-registers";
import { registerValue, type WaitPoll } from "../threads/thread-types";
import type { GuestRunner } from "./guest-runner";
import type { ActiveImport } from "./run-state";

/** Worker time a blocked caller gives runnable threads per wait poll. */
const BLOCKED_SERVICE_MS = 8;
/** Browsers hold nested timers back for this long, which would make a short sleep end late. */
const TIMER_CLAMP_MS = 4;
/** The page's next turn when `wait` ends sooner than a timer would ring. */
const soon = ({ until = Infinity }: WaitPoll): Promise<void> | undefined =>
  Math.abs(until - performance.now()) < TIMER_CLAMP_MS ? nextTask() : undefined;

/** What a thread does while its own guest code does not go on: others run, or it waits. */
export class GuestWaits {
  constructor(
    private readonly runner: Pick<GuestRunner, "cpu" | "threads" | "service" | "yieldToBrowser">,
    /** The host calls under way, the innermost last. */
    private readonly active: ActiveImport[],
    private readonly signal: AbortSignal | undefined,
  ) {}
  /** Runs other threads' work while this one stands at `pc`; returns where it goes on. */
  async outside(pc: number, work: () => Promise<void> | undefined): Promise<number> {
    // The slice whose host call started this one still has to unwind, and leaves its own PC behind.
    await Promise.resolve();
    const { cpu, threads } = this.runner;
    setProgramCounter(cpu, pc);
    await threads.control.aside(work);
    return programCounter(cpu);
  }
  /** Keeps a suspended thread at `pc` until another one resumes it. */
  held(pc: number): Promise<number> {
    const { runner } = this,
      { control } = runner.threads,
      thread = control.current;
    return this.outside(pc, async () => {
      const paused = control.holds(thread) && this.pause();
      if (paused) return paused;
      while (control.holds(thread)) {
        this.signal?.throwIfAborted();
        await runner.service(BLOCKED_SERVICE_MS);
        if (control.holds(thread)) await runner.yieldToBrowser();
      }
    });
  }
  /** Ends a guest-created thread's turn inside a host call; undefined for the main thread. */
  pause(): Promise<void> | undefined {
    const paused = this.runner.threads.pause();
    return paused && this.#goOn(paused);
  }
  /** The host calls of the thread come off the stack until it has another turn. */
  async #goOn(paused: Promise<void>): Promise<void> {
    const { active } = this,
      { id } = this.runner.threads.control.current,
      own = active.splice(active.findLastIndex((call) => call.thread !== id) + 1);
    await paused;
    active.push(...own);
  }
  async block(wait: WaitPoll): Promise<void> {
    const { cpu, threads } = this.runner,
      thread = threads.control.current,
      outer = thread.wait;
    thread.wait = wait;
    for (;;) {
      this.signal?.throwIfAborted();
      const value = thread.wait();
      if (value !== undefined) {
        thread.wait = outer;
        cpu.setReg(0, registerValue(value));
        return;
      }
      const paused = this.pause();
      if (paused) {
        await paused;
        thread.wait = outer;
        return;
      }
      // The blocked caller has yielded its CPU to runnable threads.
      await this.runner.service(BLOCKED_SERVICE_MS);
      await this.runner.yieldToBrowser(soon(wait));
    }
  }
}
