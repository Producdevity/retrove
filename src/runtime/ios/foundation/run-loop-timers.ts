import { readString } from "../../memory/guest-memory";
import { doubleBits, doubleFromBigInt, doubleFromBits, doubleWords } from "../abi/scalars";
import type { GuestArguments, HostResult } from "../objc/host";
import { REFERENCE_DATE_UNIX_SECONDS } from "./dates";
import { RunLoopMode } from "./ports";
import type { RunLoopHost } from "./run-loop-host";
import { modeName } from "./run-loop-modes";

const MIN_INTERVAL_MS = 0.1;
const MS_PER_SECOND = 1000;
const Create = { IntervalLow: 0, IntervalHigh: 1, Target: 2, Selector: 3, UserInfo: 4, Repeats: 5 };
const FireDate = {
  Date: 0,
  IntervalLow: 1,
  IntervalHigh: 2,
  Target: 3,
  Selector: 4,
  UserInfo: 5,
  Repeats: 6,
} as const;
const Invocation = { Target: 2, Repeats: 3 } as const;
const TIMER_CLASS = "NSTimer";
const RUN_LOOP_CLASS = "NSRunLoop";

interface Timer {
  target: number;
  readonly name: string;
  userInfo: number;
  readonly repeats: boolean;
  readonly interval: number;
  at: number;
  valid: boolean;
  /** The run loop that fires the timer once it is scheduled. */
  loop: number;
  /** The modes the timer is scheduled in, with the common modes listed one by one as well. */
  readonly modes: Set<string>;
  /** Whether its method runs now; a run of the loop made there passes the timer over. */
  firing: boolean;
}

interface TimerOptions {
  readonly seconds: number;
  readonly target: number;
  readonly name: string;
  readonly userInfo: number;
  readonly repeats: boolean;
  readonly schedule: boolean;
  /** The first fire time; one interval from now when absent. */
  readonly at?: number;
}

export class RunLoopTimers {
  private readonly timers = new Map<number, Timer>();
  private readonly scheduled = new Map<number, Timer>();
  constructor(private readonly host: RunLoopHost) {
    host.hostClass(TIMER_CLASS, "NSObject");
    this.install();
  }

  private create(a: GuestArguments, schedule: boolean): number {
    return this.host.autorelease(
      this.initialize(this.host.alloc(this.timerClass()), {
        seconds: doubleFromBits(a(Create.IntervalLow), a(Create.IntervalHigh)),
        target: a(Create.Target),
        name: readString(this.host.cpu, a(Create.Selector)),
        userInfo: a(Create.UserInfo),
        repeats: Boolean(a(Create.Repeats)),
        schedule,
      }),
    );
  }
  private initialize(pointer: number, options: TimerOptions): number {
    const { host } = this;
    const interval = Math.max(MIN_INTERVAL_MS, options.seconds * MS_PER_SECOND);
    const timer: Timer = {
      target: host.retain(options.target),
      name: options.name,
      userInfo: host.retain(options.userInfo),
      repeats: options.repeats,
      interval,
      at: options.at ?? performance.now() + interval,
      valid: true,
      loop: 0,
      modes: new Set(),
      firing: false,
    };
    this.timers.set(pointer, timer);
    if (options.schedule) this.add(host.runLoop(), pointer, RunLoopMode.Default);
    return pointer;
  }
  /** An NSDate as a performance.now() time. */
  private async fireTime(date: number): Promise<number> {
    const bits = await this.host.send(date, "timeIntervalSinceNow");
    if (typeof bits !== "bigint") throw new Error("Invalid NSTimer fire date");
    return performance.now() + doubleFromBigInt(bits) * MS_PER_SECOND;
  }
  get pending(): number {
    return this.scheduled.size;
  }
  /** Schedules a timer in a mode; a timer that is on another run loop already stays there. */
  add(loop: number, pointer: number, mode: string): void {
    const timer = this.timers.get(pointer),
      isNew = !this.scheduled.has(pointer);
    if (!timer?.valid || (!isNew && timer.loop !== loop)) return;
    if (isNew) {
      timer.loop = loop;
      timer.modes.clear();
      this.scheduled.set(this.host.retain(pointer), timer);
    }
    for (const name of [mode, ...this.host.commonModes.expand(loop, mode)]) timer.modes.add(name);
  }
  /** Takes a timer out of a mode, and off the run loop once no mode is left. */
  async remove(loop: number, pointer: number, mode: string): Promise<void> {
    const timer = this.scheduled.get(pointer);
    if (timer?.loop !== loop) return;
    for (const name of [mode, ...this.host.commonModes.expand(loop, mode)])
      timer.modes.delete(name);
    if ([...timer.modes].every((name) => name === RunLoopMode.Common))
      await this.unschedule(pointer);
  }
  /** Puts the timers of the common modes in the mode just made common. */
  registerCommonMode(loop: number, mode: string): void {
    for (const timer of this.scheduled.values())
      if (timer.loop === loop && timer.modes.has(RunLoopMode.Common)) timer.modes.add(mode);
  }
  contains(loop: number, pointer: number, mode: string): boolean {
    const timer = this.scheduled.get(pointer);
    return (
      timer?.loop === loop &&
      this.host.commonModes.expand(loop, mode).every((name) => timer.modes.has(name))
    );
  }
  private inMode(timer: Timer, loop: number, mode: string): boolean {
    return timer.loop === loop && this.host.commonModes.takesPart(loop, timer.modes, mode);
  }
  /** Whether a timer, one that fires now included, keeps the loop alive in this mode. */
  has(loop: number, mode: string): boolean {
    for (const timer of this.scheduled.values()) if (this.inMode(timer, loop, mode)) return true;
    return false;
  }
  /** The performance.now() time the next timer of the mode fires; Infinity without one. */
  nextDue(loop: number, mode: string): number {
    let next = Infinity;
    for (const timer of this.scheduled.values())
      if (!timer.firing && timer.at < next && this.inMode(timer, loop, mode)) next = timer.at;
    return next;
  }
  /** The CFAbsoluteTime the next timer of the mode fires at, or 0 without one. */
  nextFireDate(loop: number, mode: string): number {
    const next = this.nextDue(loop, mode);
    if (!Number.isFinite(next)) return 0;
    const wait = (next - performance.now()) / MS_PER_SECOND;
    return Date.now() / MS_PER_SECOND - REFERENCE_DATE_UNIX_SECONDS + wait;
  }
  /** Takes every timer off the run loop of a thread that has ended. */
  async forget(loop: number): Promise<void> {
    for (const [pointer, timer] of [...this.scheduled])
      if (timer.loop === loop) await this.unschedule(pointer);
  }
  /** The earliest scheduled fire time, or the distant future when no timer is scheduled. */
  private limitDate(loop: number, mode: string): Promise<HostResult> {
    const { host } = this;
    const dates = host.names.get("NSDate") ?? 0;
    const next = this.nextDue(loop, mode);
    if (!Number.isFinite(next)) return host.send(dates, "distantFuture");
    const seconds = (next - performance.now()) / MS_PER_SECOND;
    return host.send(dates, "dateWithTimeIntervalSinceNow:", doubleWords(seconds));
  }

  private timerClass(): number {
    const pointer = this.host.names.get(TIMER_CLASS);
    if (pointer === undefined) throw new Error("Missing host class NSTimer");
    return pointer;
  }

  async invalidate(pointer: number): Promise<void> {
    const timer = this.timers.get(pointer);
    if (!timer?.valid) return;
    timer.valid = false;
    await this.host.release(timer.target);
    await this.host.release(timer.userInfo);
    timer.target = 0;
    timer.userInfo = 0;
    if (this.scheduled.delete(pointer)) await this.host.release(pointer);
  }

  /** Calls the timer's method; `fire` does so without a change to the schedule. */
  private async fire(pointer: number): Promise<void> {
    const timer = this.timers.get(pointer);
    if (!timer?.valid) return;
    const { firing } = timer;
    timer.firing = true;
    try {
      await this.host.send(timer.target, timer.name, [pointer]);
    } finally {
      timer.firing = firing;
      if (!timer.repeats) await this.invalidate(pointer);
    }
  }

  private async unschedule(pointer: number): Promise<void> {
    if (this.scheduled.delete(pointer)) await this.host.release(pointer);
  }

  /**
   * Fires each due timer once. The next time counts from the one that was due, not from `now`, so
   * that a loop which turns with the display keeps the timer's rate. Times that passed are skipped,
   * but not one that has only just passed: a timer due right at a refresh would lose every other turn.
   */
  fireDue(now: number, loop: number, mode: string): Promise<void> | undefined {
    return this.nextDue(loop, mode) <= now ? this.fireAll(now, loop, mode) : undefined;
  }
  private async fireAll(now: number, loop: number, mode: string): Promise<void> {
    const timers = [...this.scheduled].filter(([, timer]) => this.inMode(timer, loop, mode));
    for (const [pointer, timer] of timers) {
      if (!this.scheduled.has(pointer) || timer.firing || timer.at > now) continue;
      timer.at += Math.max(1, Math.round((now - timer.at) / timer.interval)) * timer.interval;
      await this.fire(pointer);
    }
  }

  private install(): void {
    const { method, destroy } = this.host;
    method(
      TIMER_CLASS,
      true,
      "scheduledTimerWithTimeInterval:target:selector:userInfo:repeats:",
      (_, a) => this.create(a, true),
    );
    method(TIMER_CLASS, true, "timerWithTimeInterval:target:selector:userInfo:repeats:", (_, a) =>
      this.create(a, false),
    );
    this.installVariants();
    method(TIMER_CLASS, false, "invalidate", (self) => this.invalidate(self));
    method(TIMER_CLASS, false, "fire", (self) => this.fire(self));
    method(TIMER_CLASS, false, "isValid", (self) => Number(this.timers.get(self)?.valid ?? false));
    method(TIMER_CLASS, false, "userInfo", (self) => this.timers.get(self)?.userInfo ?? 0);
    method(TIMER_CLASS, false, "timeInterval", (self) =>
      doubleBits((this.timers.get(self)?.interval ?? 0) / MS_PER_SECOND),
    );
    method(TIMER_CLASS, false, "dealloc", async (self) => {
      await this.invalidate(self);
      this.timers.delete(self);
      destroy(self);
    });
    method(RUN_LOOP_CLASS, false, "addTimer:forMode:", (self, a) =>
      this.add(self, a(0), modeName(this.host, a(1))),
    );
  }
  private installVariants(): void {
    const { method, cpu, autorelease, alloc } = this.host;
    method(
      TIMER_CLASS,
      false,
      "initWithFireDate:interval:target:selector:userInfo:repeats:",
      async (self, a) =>
        this.initialize(self, {
          seconds: doubleFromBits(a(FireDate.IntervalLow), a(FireDate.IntervalHigh)),
          target: a(FireDate.Target),
          name: readString(cpu, a(FireDate.Selector)),
          userInfo: a(FireDate.UserInfo),
          repeats: Boolean(a(FireDate.Repeats)),
          schedule: false,
          at: await this.fireTime(a(FireDate.Date)),
        }),
    );
    for (const [selector, schedule] of [
      ["scheduledTimerWithTimeInterval:invocation:repeats:", true],
      ["timerWithTimeInterval:invocation:repeats:", false],
    ] as const)
      method(TIMER_CLASS, true, selector, (_, a) =>
        autorelease(
          this.initialize(alloc(this.timerClass()), {
            seconds: doubleFromBits(a(Create.IntervalLow), a(Create.IntervalHigh)),
            target: a(Invocation.Target),
            name: "invoke",
            userInfo: 0,
            repeats: Boolean(a(Invocation.Repeats)),
            schedule,
          }),
        ),
      );
    method(TIMER_CLASS, false, "setFireDate:", async (self, a) => {
      const timer = this.timers.get(self);
      if (timer) timer.at = await this.fireTime(a(0));
    });
    method(TIMER_CLASS, false, "fireDate", (self) => {
      const timer = this.timers.get(self);
      if (!timer) return 0;
      const seconds = (timer.at - performance.now()) / MS_PER_SECOND;
      return this.host.send(
        this.host.names.get("NSDate") ?? 0,
        "dateWithTimeIntervalSinceNow:",
        doubleWords(seconds),
      );
    });
    method(RUN_LOOP_CLASS, false, "limitDateForMode:", (self, a) =>
      this.limitDate(self, modeName(this.host, a(0))),
    );
    method(RUN_LOOP_CLASS, false, "getCFRunLoop", (self) => self);
  }
}
