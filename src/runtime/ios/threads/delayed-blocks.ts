const NANOSECONDS_PER_SECOND = 1_000_000_000n;
const NANOSECONDS_PER_MILLISECOND = 1_000_000;
const MILLISECONDS_PER_SECOND = 1000;
const ZERO = 0n;
const FIRST_INSTANT = 1n;
const WORD_BITS = 32n;
const WIDE_BITS = 64;
/** DISPATCH_TIME_NOW and DISPATCH_TIME_FOREVER. Wall-clock times have the top bit set. */
const Time = { Now: 0n, Forever: 0xffff_ffff_ffff_ffffn, Wall: 0x8000_0000_0000_0000n } as const;

/** The mach_absolute_time clock, in nanoseconds. */
export const uptime = (): bigint =>
  BigInt(Math.floor(performance.now() * NANOSECONDS_PER_MILLISECOND));
const wallClock = (): bigint =>
  BigInt(Date.now()) * (NANOSECONDS_PER_SECOND / BigInt(MILLISECONDS_PER_SECOND));

export const wideArgument = (a: (index: number) => number, index: number): bigint =>
  BigInt(a(index) >>> 0) | (BigInt(a(index + 1) >>> 0) << WORD_BITS);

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
function deadline(when: bigint): bigint | undefined {
  if (when === Time.Forever) return undefined;
  if (when >= Time.Wall) return uptime() + (BigInt.asUintN(WIDE_BITS, -when) - wallClock());
  return when;
}

export interface DelayedBlock {
  readonly queue: number;
  readonly block: number;
}
/** Copied blocks waiting for their dispatch_after time. */
export class DelayedBlocks {
  private readonly waiting: (DelayedBlock & { readonly due: bigint })[] = [];
  add(when: bigint, queue: number, block: number): void {
    const due = deadline(when);
    if (due !== undefined) this.waiting.push({ due, queue, block });
  }
  isDue(): boolean {
    const now = uptime();
    return this.waiting.some((item) => item.due <= now);
  }
  /** Removes the due blocks, earliest first. */
  take(): readonly DelayedBlock[] {
    const now = uptime(),
      due = this.waiting.filter((item) => item.due <= now);
    if (!due.length) return due;
    const rest = this.waiting.filter((item) => item.due > now);
    this.waiting.splice(0, Infinity, ...rest);
    return due.sort((left, right) => Number(left.due - right.due));
  }
}
