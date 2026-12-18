import { TIME_FOREVER } from "./delayed-blocks";

const ONE = 1n;

/** When a timer source expires next and how often it repeats afterwards. */
export class TimerSchedule {
  #due: bigint | undefined;
  #interval: bigint | undefined;
  /** `start` is an uptime in nanoseconds; DISPATCH_TIME_FOREVER as the interval makes it one-shot. */
  arm(start: bigint | undefined, interval: bigint): void {
    this.#due = start;
    this.#interval = interval === TIME_FOREVER ? undefined : interval || ONE;
  }
  get due(): bigint | undefined {
    return this.#due;
  }
  disarm(): void {
    this.#due = undefined;
  }
  /** How many times it expired by `now`, moving the next expiry past `now`. */
  expire(now: bigint): number {
    if (this.#due === undefined || now < this.#due) return 0;
    if (this.#interval === undefined) {
      this.#due = undefined;
      return 1;
    }
    const ticks = (now - this.#due) / this.#interval + ONE;
    this.#due += ticks * this.#interval;
    return Number(ticks);
  }
}
