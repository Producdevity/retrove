import { readString } from "../../memory/guest-memory";
import { doubleBits, doubleFromBigInt, doubleFromBits, doubleWords } from "../abi/scalars";
import type { GuestArguments, HostResult } from "../objc/host";
import type { RunLoopHost } from "./run-loop-host";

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
  readonly scheduled = new Map<number, Timer>();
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
      loop: host.runLoop(),
    };
    this.timers.set(pointer, timer);
    if (options.schedule) this.scheduled.set(host.retain(pointer), timer);
    return pointer;
  }
  /** An NSDate as a performance.now() time. */
  private async fireTime(date: number): Promise<number> {
    const bits = await this.host.send(date, "timeIntervalSinceNow");
    if (typeof bits !== "bigint") throw new Error("Invalid NSTimer fire date");
    return performance.now() + doubleFromBigInt(bits) * MS_PER_SECOND;
  }
  scheduledOn(loop: number): number[] {
    return [...this.scheduled].filter(([, timer]) => timer.loop === loop).map(([at]) => at);
  }
  /** The performance.now() time the next timer of `loop` fires; Infinity without one. */
  nextDue(loop: number): number {
    return Math.min(...this.scheduledOn(loop).map((at) => this.scheduled.get(at)?.at ?? Infinity));
  }
  /** The earliest scheduled fire time, or the distant future when no timer is scheduled. */
  private limitDate(loop: number): Promise<HostResult> {
    const { host } = this;
    const dates = host.names.get("NSDate") ?? 0;
    const next = this.nextDue(loop);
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

  async fire(pointer: number): Promise<void> {
    const timer = this.timers.get(pointer);
    if (!timer?.valid) return;
    timer.at = performance.now() + timer.interval;
    try {
      await this.host.send(timer.target, timer.name, [pointer]);
    } finally {
      if (!timer.repeats) await this.invalidate(pointer);
    }
  }

  async unschedule(pointer: number): Promise<void> {
    if (this.scheduled.delete(pointer)) await this.host.release(pointer);
  }

  async fireDue(now: number, loop: number): Promise<void> {
    for (const [pointer, timer] of [...this.scheduled])
      if (timer.valid && timer.loop === loop && timer.at <= now) await this.fire(pointer);
  }

  private install(): void {
    const { method, retain, destroy } = this.host;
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
    method(RUN_LOOP_CLASS, false, "addTimer:forMode:", (self, a) => {
      const pointer = a(0),
        timer = this.timers.get(pointer);
      if (!timer?.valid || this.scheduled.has(pointer)) return;
      timer.loop = self;
      this.scheduled.set(retain(pointer), timer);
    });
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
    method(RUN_LOOP_CLASS, false, "limitDateForMode:", (self) => this.limitDate(self));
    method(RUN_LOOP_CLASS, false, "getCFRunLoop", (self) => self);
  }
}
