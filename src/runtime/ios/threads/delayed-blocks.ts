const NANOSECONDS_PER_SECOND = 1_000_000_000n;
const NANOSECONDS_PER_MILLISECOND = 1_000_000;
const MILLISECONDS_PER_SECOND = 1000;
const ZERO = 0n;
const FIRST_INSTANT = 1n;
const WORD_BITS = 32n;
const WIDE_BITS = 64;
/** DISPATCH_TIME_NOW and DISPATCH_TIME_FOREVER. Wall-clock times have the top bit set. */
const Time = { Now: 0n, Forever: 0xffff_ffff_ffff_ffffn, Wall: 0x8000_0000_0000_0000n } as const;

export const TIME_FOREVER = Time.Forever;
export const TIME_NOW = Time.Now;

/** The mach_absolute_time clock, in nanoseconds. */
export const uptime = (): bigint =>
  BigInt(Math.floor(performance.now() * NANOSECONDS_PER_MILLISECOND));
export const wallClock = (): bigint =>
  BigInt(Date.now()) * (NANOSECONDS_PER_SECOND / BigInt(MILLISECONDS_PER_SECOND));

export const wideArgument = (a: (index: number) => number, index: number): bigint =>
  BigInt(a(index) >>> 0) | (BigInt(a(index + 1) >>> 0) << WORD_BITS);

/** dispatch_walltime: a wall-clock instant (nanoseconds since the epoch, or now) moved by a delta. */
export function dispatchWalltime(instant: bigint | undefined, delta: bigint): bigint {
  const moved = (instant ?? wallClock()) + BigInt.asIntN(WIDE_BITS, delta);
  return moved <= FIRST_INSTANT ? Time.Forever : BigInt.asUintN(WIDE_BITS, -moved);
}

/** dispatch_time: `when` moved by a signed delta, kept on its own clock. */
export function dispatchTime(when: bigint, delta: bigint): bigint {
  if (when === Time.Forever) return Time.Forever;
  const signed = BigInt.asIntN(WIDE_BITS, delta);
  if (when >= Time.Wall) return BigInt.asUintN(WIDE_BITS, when - signed);
  const moved = (when === Time.Now ? uptime() : when) + signed;
  if (moved >= Time.Wall) return Time.Forever;
  return moved > ZERO ? moved : FIRST_INSTANT;
}
/** The uptime at which a dispatch_time_t is due; undefined for DISPATCH_TIME_FOREVER. */
export function dispatchDeadline(when: bigint): bigint | undefined {
  if (when === Time.Forever) return undefined;
  if (when >= Time.Wall) return uptime() + (BigInt.asUintN(WIDE_BITS, -when) - wallClock());
  return when;
}

interface Delayed<T> {
  readonly due: bigint;
  readonly item: T;
}
/** Items waiting for their dispatch_after time. */
export class DelayedItems<T> {
  private readonly waiting: Delayed<T>[] = [];
  /** False for DISPATCH_TIME_FOREVER, which never fires. */
  add(when: bigint, item: T): boolean {
    const due = dispatchDeadline(when);
    if (due === undefined) return false;
    this.waiting.push({ due, item });
    return true;
  }
  isDue(): boolean {
    if (!this.waiting.length) return false;
    const now = uptime();
    return this.waiting.some((entry) => entry.due <= now);
  }
  /** Removes the due items, earliest first. */
  take(): T[] {
    const now = uptime(),
      due = this.waiting.filter((entry) => entry.due <= now);
    if (!due.length) return [];
    const rest = this.waiting.filter((entry) => entry.due > now);
    this.waiting.splice(0, Infinity, ...rest);
    return due.sort((left, right) => Number(left.due - right.due)).map((entry) => entry.item);
  }
}
