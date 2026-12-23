import { doubleFromBigInt, doubleWords } from "../../abi/scalars";
import { classPointer } from "../../foundation/core-foundation/types";
import { uptime } from "../../threads/delayed-blocks";
import type { MediaHost } from "../objects/media-host";
import { secondsOfTime } from "../core-media-time";
import { subtract } from "../time/arithmetic";
import type { Time } from "../time/rational";

const NANOSECONDS_PER_SECOND = 1_000_000_000;
const DAYS_PER_YEAR = 365;
const SECONDS_PER_DAY = 86400;
const SECONDS_PER_YEAR = DAYS_PER_YEAR * SECONDS_PER_DAY;
const YEARS_TO_NEVER = 256;
/** kCMTimebaseVeryLongCFTimeInterval, which stands for never. */
const NEVER_SECONDS = YEARS_TO_NEVER * SECONDS_PER_YEAR;
/** A run loop timer with a shorter interval would fire again by itself. */
const SHORTEST_INTERVAL = SECONDS_PER_YEAR;

/** A run loop timer or dispatch source that fires by the time of a timebase. */
export interface TimebaseTimer {
  readonly object: number;
  readonly source: boolean;
  /** The time to fire at, until the timer has fired. */
  fireTime: Time | undefined;
  /** The uptime in nanoseconds it is set to fire at. */
  due: bigint | undefined;
}

/** Where a timebase stands and how fast it moves against the host's time. */
export interface Pace {
  readonly now: Time;
  readonly rate: number;
}

/** Sets the timers of timebases to the host time that their fire times come to. */
export class TimebaseTimers {
  constructor(private readonly host: MediaHost) {}

  /** Whether the object is a timer that a timebase can drive, and when not, why. */
  async usable(object: number, source: boolean): Promise<"yes" | "no" | "short interval"> {
    const { host } = this;
    if (source) return host.sourceTimers()?.isTimer(object) ? "yes" : "no";
    if (!host.isKind(object, "NSTimer") || !(await host.send(object, "isValid"))) return "no";
    const interval = await host.send(object, "timeInterval");
    return typeof interval === "bigint" && doubleFromBigInt(interval) >= SHORTEST_INTERVAL
      ? "yes"
      : "short interval";
  }
  /** A timer that waits for a fire time; it keeps the object. */
  create(object: number, source: boolean): TimebaseTimer {
    if (source) this.host.sourceTimers()?.retain(object);
    else this.host.retain(object);
    return { object, source, fireTime: undefined, due: undefined };
  }
  async release(timer: TimebaseTimer): Promise<void> {
    await this.set(timer, undefined);
    if (timer.source) await this.host.sourceTimers()?.release(timer.object);
    else await this.host.release(timer.object);
  }
  /** Fires at a time of the timebase, or never; replaces what the timer waited for. */
  async schedule(timer: TimebaseTimer, fireTime: Time | undefined, pace: Pace): Promise<void> {
    timer.fireTime = fireTime;
    await this.place(timer, pace);
  }
  async fireNow(timer: TimebaseTimer): Promise<void> {
    timer.fireTime = undefined;
    await this.set(timer, 0);
  }
  /** Follows a change of the timebase; a timer that is due already is left to fire. */
  async follow(timer: TimebaseTimer, pace: Pace): Promise<void> {
    if (!timer.fireTime) return;
    if (timer.due !== undefined && timer.due <= uptime()) timer.fireTime = undefined;
    else await this.place(timer, pace);
  }
  private place(timer: TimebaseTimer, { now, rate }: Pace): Promise<void> {
    const wait = timer.fireTime ? secondsOfTime(subtract(timer.fireTime, now)) / rate : Infinity;
    return this.set(timer, rate && Number.isFinite(wait) ? Math.max(wait, 0) : undefined);
  }
  private async set(timer: TimebaseTimer, seconds: number | undefined): Promise<void> {
    const { host } = this;
    timer.due =
      seconds === undefined
        ? undefined
        : uptime() + BigInt(Math.round(seconds * NANOSECONDS_PER_SECOND));
    if (timer.source) {
      host.sourceTimers()?.fireAt(timer.object, timer.due);
      return;
    }
    const date = await host.send(classPointer(host, "NSDate"), "dateWithTimeIntervalSinceNow:", [
      ...doubleWords(seconds ?? NEVER_SECONDS),
    ]);
    await host.send(timer.object, "setFireDate:", [Number(date)]);
  }
}
