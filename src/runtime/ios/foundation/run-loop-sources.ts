import { WORD_BYTES, doubleFromBits } from "../abi/scalars";
import type { HostResult } from "../objc/host";
import { RunLoopMode } from "./ports";
import { registrationKey as key } from "./run-loop-modes";
import { RunLoopActivity } from "./run-loop-observers";
import type { LoopState, Run, RunLoopSourceHost, Source } from "./run-loop-source-model";

/** CFRunLoopRunInMode results. */
export const RunLoopResult = { Finished: 1, Stopped: 2, TimedOut: 3, HandledSource: 4 } as const;
/** Word offsets in CFRunLoopSourceContext version 0. */
const Context = { Version: 0, Info: 1, Retain: 2, Release: 3, Schedule: 7, Cancel: 8, Perform: 9 };
const SOURCE_CONTEXT_WORDS = 10;
const SOURCE_CLASS = "__CFRunLoopSource";
/** CFRunLoopRunInMode registers: the double occupies r1:r2 under the iOS APCS ABI. */
const RunArgument = { Mode: 0, SecondsLow: 1, SecondsHigh: 2, ReturnAfterSource: 3 } as const;
const MILLISECONDS_PER_SECOND = 1000;

type Arguments = (index: number) => number;
type WaitResult = number | { again: true; wait(): number | undefined };

/** CFRunLoopSource version 0 and the CFRunLoop run, stop and wake functions. */
export class RunLoopSources {
  private readonly sources = new Map<number, Source>();
  private readonly loops = new Map<number, LoopState>();
  private readonly runs = new Map<number, Run>();
  private readonly klass: number;
  constructor(private readonly host: RunLoopSourceHost) {
    this.klass = host.hostClass(SOURCE_CLASS, "NSObject");
    host.method(SOURCE_CLASS, false, "dealloc", async (self) => {
      await this.invalidate(self);
      const source = this.sources.get(self);
      this.sources.delete(self);
      if (source?.release) await host.callGuest(source.release, [source.info]);
      host.destroy(self);
    });
  }
  order(pointer: number): number {
    return this.sources.get(pointer)?.order ?? 0;
  }
  isValid(pointer: number): boolean {
    return this.sources.get(pointer)?.valid ?? false;
  }
  /** The CFRunLoopSourceContext words of the source, with the retained info. */
  context(pointer: number): readonly number[] {
    return this.sources.get(pointer)?.context ?? [];
  }
  /** Registers sources that were added to the common modes in the mode just made common. */
  async registerCommonMode(loop: number, mode: string): Promise<void> {
    for (const source of this.sources.values()) {
      const common = [...source.registrations].find(
        ([entry, registered]) =>
          entry.startsWith(`${loop}:`) && this.host.text(registered) === RunLoopMode.Common,
      );
      if (!source.valid || !common) continue;
      source.registrations.set(key(loop, mode), common[1]);
      if (source.schedule)
        await this.host.callGuest(source.schedule, [source.info, loop, common[1]]);
    }
  }
  modeName(mode: number): string {
    return this.host.text(mode);
  }
  private loop(pointer: number): LoopState {
    let state = this.loops.get(pointer);
    if (!state) {
      state = { stopped: false, woken: false };
      this.loops.set(pointer, state);
    }
    return state;
  }
  async create(order: number, context: number): Promise<number> {
    if (!context) return 0;
    const word = (index: number): number => this.host.read(context + index * WORD_BYTES);
    if (word(Context.Version) !== 0)
      throw new Error("Only version 0 CFRunLoopSource contexts are supported.");
    const retain = word(Context.Retain),
      info = retain ? await this.host.callGuest(retain, [word(Context.Info)]) : word(Context.Info),
      pointer = this.host.alloc(this.klass),
      words = Array.from({ length: SOURCE_CONTEXT_WORDS }, (_, index) => word(index));
    words[Context.Info] = info;
    this.sources.set(pointer, {
      order,
      context: words,
      info,
      release: word(Context.Release),
      schedule: word(Context.Schedule),
      cancel: word(Context.Cancel),
      perform: word(Context.Perform),
      signaled: false,
      valid: true,
      registrations: new Map(),
    });
    return pointer;
  }
  /** A source whose perform runs host code; the caller owns the returned reference. */
  createHost(run: () => Promise<void>): number {
    const pointer = this.host.alloc(this.klass);
    this.sources.set(pointer, {
      order: 0,
      context: [],
      info: 0,
      release: 0,
      schedule: 0,
      cancel: 0,
      perform: 0,
      run,
      signaled: false,
      valid: true,
      registrations: new Map(),
    });
    return pointer;
  }
  private async fire(source: Source): Promise<void> {
    if (source.run) await source.run();
    else if (source.perform) await this.host.callGuest(source.perform, [source.info]);
  }
  async add(loop: number, pointer: number, mode: number): Promise<void> {
    const source = this.sources.get(pointer);
    if (!source?.valid) return;
    for (const name of this.host.commonModes.expand(loop, this.host.text(mode))) {
      const entry = key(loop, name);
      if (source.registrations.has(entry)) continue;
      source.registrations.set(entry, mode);
      if (source.schedule) await this.host.callGuest(source.schedule, [source.info, loop, mode]);
    }
  }
  async remove(loop: number, pointer: number, mode: number): Promise<void> {
    const source = this.sources.get(pointer);
    if (!source) return;
    for (const name of this.host.commonModes.expand(loop, this.host.text(mode))) {
      if (!source.registrations.delete(key(loop, name))) continue;
      if (source.cancel) await this.host.callGuest(source.cancel, [source.info, loop, mode]);
    }
  }
  async invalidate(pointer: number): Promise<void> {
    const source = this.sources.get(pointer);
    if (!source?.valid) return;
    source.valid = false;
    const entries = [...source.registrations];
    source.registrations.clear();
    for (const [entry, mode] of entries)
      if (source.cancel)
        await this.host.callGuest(source.cancel, [
          source.info,
          Number(entry.slice(0, entry.indexOf(":"))),
          mode,
        ]);
  }
  signal(pointer: number): void {
    const source = this.sources.get(pointer);
    if (source?.valid) source.signaled = true;
  }
  isSignaled(pointer: number): number {
    return Number(this.sources.get(pointer)?.signaled ?? false);
  }
  stop(loop: number): void {
    this.loop(loop).stopped = true;
  }
  wake(loop: number): void {
    this.loop(loop).woken = true;
  }
  private registered(loop: number, mode: string): Source[] {
    const entry = key(loop, mode);
    return [...this.sources.values()]
      .filter((source) => source.valid && source.registrations.has(entry))
      .toSorted((left, right) => left.order - right.order);
  }
  private ready(run: Run): boolean {
    const state = this.loop(run.loop);
    return (
      state.stopped ||
      state.woken ||
      Date.now() >= run.deadline ||
      this.host.pending(run.loop, run.mode) ||
      this.registered(run.loop, run.mode).some((source) => source.signaled)
    );
  }
  private async service(run: Run): Promise<boolean> {
    const { observers } = this.host;
    await observers.notify(run.loop, run.mode, RunLoopActivity.BeforeTimers);
    let handled = await this.host.poll(run.loop, run.mode);
    await observers.notify(run.loop, run.mode, RunLoopActivity.BeforeSources);
    if (await observers.performBlocks(run.loop, run.mode)) handled = true;
    for (const source of this.registered(run.loop, run.mode)) {
      if (!source.signaled) continue;
      source.signaled = false;
      await this.fire(source);
      handled = true;
      if (run.once) break;
    }
    return handled;
  }
  /** The modes the run loop has: the default mode and every mode a source is registered in. */
  modes(loop: number): string[] {
    const names = new Set<string>([RunLoopMode.Default]);
    const prefix = `${loop}:`;
    for (const source of this.sources.values())
      if (source.valid)
        for (const entry of source.registrations.keys())
          if (entry.startsWith(prefix)) names.add(entry.slice(prefix.length));
    return [...names];
  }
  contains(loop: number, pointer: number, mode: string): boolean {
    const source = this.sources.get(pointer);
    return (
      Boolean(source?.valid) &&
      this.host.commonModes
        .expand(loop, mode)
        .every((name) => source?.registrations.has(key(loop, name)))
    );
  }
  /** Whether a valid source is registered; used by -[NSRunLoop runMode:beforeDate:]. */
  has(loop: number, mode: string): boolean {
    return this.registered(loop, mode).length > 0;
  }
  signaled(loop: number, mode: string): boolean {
    return this.registered(loop, mode).some((source) => source.signaled);
  }
  /** One turn for -[NSRunLoop runMode:beforeDate:]: observers around `deliver` and the signaled sources. */
  async turn(loop: number, mode: string, deliver: () => Promise<boolean>): Promise<boolean> {
    const { observers } = this.host;
    await observers.notify(loop, mode, RunLoopActivity.BeforeTimers);
    const delivered = await deliver();
    await observers.notify(loop, mode, RunLoopActivity.BeforeSources);
    const blocks = await observers.performBlocks(loop, mode);
    return (await this.perform(loop, mode)) || delivered || blocks;
  }
  async perform(loop: number, mode: string): Promise<boolean> {
    let handled = false;
    for (const source of this.registered(loop, mode)) {
      if (!source.signaled) continue;
      source.signaled = false;
      await this.fire(source);
      handled = true;
    }
    return handled;
  }
  private alive(run: Run): boolean {
    return this.registered(run.loop, run.mode).length > 0 || this.host.hasPort(run.loop, run.mode);
  }
  /** Runs one turn; waits re-enter through the import gate with r0 restored to `resume`. */
  async run(
    thread: number,
    resume: number,
    start: () => Omit<Run, "resuming">,
  ): Promise<WaitResult> {
    const previous = this.runs.get(thread),
      resuming = Boolean(previous?.resuming),
      run = previous?.resuming ? previous : { ...start(), resuming: false },
      { observers } = this.host;
    this.runs.set(thread, run);
    run.resuming = false;
    const state = this.loop(run.loop);
    state.woken = false;
    const finish = async (result: number): Promise<number> => {
      this.runs.delete(thread);
      await observers.exit(run.loop, run.mode);
      return result;
    };
    if (resuming) await observers.afterWaiting(run.loop, run.mode);
    else await observers.entry(run.loop, run.mode);
    if (state.stopped) {
      state.stopped = false;
      return finish(RunLoopResult.Stopped);
    }
    const handled = await this.service(run);
    if (handled && run.once) return finish(RunLoopResult.HandledSource);
    if (!this.alive(run)) return finish(RunLoopResult.Finished);
    if (Date.now() >= run.deadline) return finish(RunLoopResult.TimedOut);
    run.resuming = true;
    this.runs.set(thread, run);
    await observers.beforeWaiting(run.loop, run.mode);
    return { again: true, wait: () => (this.ready(run) ? resume : undefined) };
  }
  /** The mode of the loop's innermost CFRunLoopRunInMode, CFRunLoopRun or -[NSRunLoop run]. */
  mode(loop: number): string | undefined {
    return [...this.runs.values()].find((run) => run.loop === loop)?.mode;
  }
  /** -[NSRunLoop run] and runUntilDate: go on after CFRunLoopStop, until the date or without sources. */
  async runUntil(thread: number, loop: number, deadline: number): Promise<HostResult> {
    let result: WaitResult;
    do
      result = await this.run(thread, loop, () => ({
        loop,
        mode: RunLoopMode.Default,
        deadline,
        once: false,
      }));
    while (result === RunLoopResult.Stopped);
    return typeof result === "number" ? undefined : result;
  }
  runInMode(thread: number, args: Arguments): Promise<WaitResult> {
    return this.run(thread, args(RunArgument.Mode), () => {
      const duration =
        doubleFromBits(args(RunArgument.SecondsLow), args(RunArgument.SecondsHigh)) *
        MILLISECONDS_PER_SECOND;
      return {
        loop: this.host.currentLoop(),
        mode: this.host.text(args(RunArgument.Mode)),
        deadline: Date.now() + (Number.isFinite(duration) ? Math.max(0, duration) : Infinity),
        once: Boolean(args(RunArgument.ReturnAfterSource)),
      };
    });
  }
  /** CFRunLoopRun repeats default-mode turns until the loop stops or has nothing to run. */
  async runDefault(thread: number): Promise<number | { again: true; wait(): number | undefined }> {
    const result = await this.run(thread, 0, () => ({
      loop: this.host.currentLoop(),
      mode: RunLoopMode.Default,
      deadline: Infinity,
      once: false,
    }));
    return typeof result === "number" ? 0 : result;
  }
}
