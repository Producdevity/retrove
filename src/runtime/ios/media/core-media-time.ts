import { f64, i64, doubleWide, type Argument } from "../libc/float-words";

/** CMTime as CoreMedia lays it out: value, timescale, flags, epoch. */
const CMTime = { Value: 0, Timescale: 8, Flags: 12, Epoch: 16, Bytes: 24 } as const;
/** CMTimeFlags. */
export const CMTimeFlags = {
  Valid: 0x1,
  HasBeenRounded: 0x2,
  PositiveInfinity: 0x4,
  NegativeInfinity: 0x8,
  Indefinite: 0x10,
} as const;
const INT64_LIMIT = 0x8000_0000_0000_0000;
const INFINITE_TIMESCALE = 0;
const NO_EPOCH = 0n;
/** Arguments after the hidden result pointer. */
const Result = { Value: 1, Seconds: 1, Timescale: 3 } as const;
/** CMTime passed by value takes r0..r3: value in two words, then timescale and flags. */
const ByValue = { Value: 0, Timescale: 2, Flags: 3 } as const;

export interface Parts {
  readonly value: bigint;
  readonly timescale: number;
  readonly flags: number;
  /** Zero unless it is given. */
  readonly epoch?: bigint;
}
export const INVALID_TIME: Parts = { value: 0n, timescale: 0, flags: 0 };

export function timeBytes({ value, timescale, flags, epoch = NO_EPOCH }: Parts): Uint8Array {
  const bytes = new Uint8Array(CMTime.Bytes);
  const view = new DataView(bytes.buffer);
  view.setBigInt64(CMTime.Value, value, true);
  view.setInt32(CMTime.Timescale, timescale, true);
  view.setUint32(CMTime.Flags, flags, true);
  view.setBigInt64(CMTime.Epoch, epoch, true);
  return bytes;
}

const infinity = (negative: boolean): Parts => ({
  value: 0n,
  timescale: INFINITE_TIMESCALE,
  flags:
    CMTimeFlags.Valid | (negative ? CMTimeFlags.NegativeInfinity : CMTimeFlags.PositiveInfinity),
});

/** The time for `seconds` at `timescale`, which shrinks when the value would not fit 64 bits. */
export function timeFromSeconds(seconds: number, timescale: number): Parts {
  if (Number.isNaN(seconds) || timescale <= 0) return INVALID_TIME;
  if (!Number.isFinite(seconds)) return infinity(seconds < 0);
  // An overflowing value halves the timescale, down to whole seconds.
  let scale = timescale;
  while (Math.abs(seconds) * scale >= INT64_LIMIT) {
    if (scale === 1) return infinity(seconds < 0);
    scale >>= 1;
  }
  const value = Math.round(seconds * scale),
    exact = scale === timescale && value / scale === seconds,
    rounded = exact ? 0 : CMTimeFlags.HasBeenRounded;
  return { value: BigInt(value), timescale: scale, flags: CMTimeFlags.Valid | rounded };
}

/** The seconds a time stands for: NaN for invalid and indefinite times. */
export function secondsOfTime({ value, timescale, flags }: Parts): number {
  if (!(flags & CMTimeFlags.Valid) || flags & CMTimeFlags.Indefinite) return NaN;
  if (flags & CMTimeFlags.PositiveInfinity) return Infinity;
  if (flags & CMTimeFlags.NegativeInfinity) return -Infinity;
  return timescale > 0 ? Number(value) / timescale : NaN;
}

/** CMTimeMake, CMTimeMakeWithSeconds and CMTimeGetSeconds. */
export function coreMediaTimeFunctions(
  writeBytes: (address: number, bytes: Uint8Array) => void,
): Record<string, (a: Argument) => number | bigint> {
  const store = (a: Argument, parts: Parts): number => {
    writeBytes(a(0), timeBytes(parts));
    return a(0);
  };
  return {
    _CMTimeMake: (a) => {
      const timescale = a(Result.Timescale) | 0;
      return store(
        a,
        timescale > 0
          ? { value: i64(a, Result.Value), timescale, flags: CMTimeFlags.Valid }
          : INVALID_TIME,
      );
    },
    _CMTimeMakeWithSeconds: (a) =>
      store(a, timeFromSeconds(f64(a, Result.Seconds), a(Result.Timescale) | 0)),
    _CMTimeGetSeconds: (a) =>
      doubleWide(
        secondsOfTime({
          value: i64(a, ByValue.Value),
          timescale: a(ByValue.Timescale) | 0,
          flags: a(ByValue.Flags) >>> 0,
        }),
      ),
  };
}

const ZERO_TIME: Parts = { value: 0n, timescale: 1, flags: CMTimeFlags.Valid };
const INDEFINITE_TIME: Parts = {
  value: 0n,
  timescale: 0,
  flags: CMTimeFlags.Valid | CMTimeFlags.Indefinite,
};
const timeRangeBytes = (start: Parts, duration: Parts): Uint8Array => {
  const bytes = new Uint8Array(CMTime.Bytes + CMTime.Bytes);
  bytes.set(timeBytes(start));
  bytes.set(timeBytes(duration), CMTime.Bytes);
  return bytes;
};

const CMSampleTimingInfoBytes = CMTime.Bytes + CMTime.Bytes + CMTime.Bytes;
/** CVTime: a 64-bit value, a 32-bit scale and flags, of which bit 0 marks an indefinite time. */
const CVTime = { Flags: 12, Bytes: 16, Indefinite: 1 } as const;
function indefiniteVideoTime(): Uint8Array {
  const bytes = new Uint8Array(CVTime.Bytes);
  bytes[CVTime.Flags] = CVTime.Indefinite;
  return bytes;
}

/** The time structures CoreMedia and CoreVideo export, as the bytes of each symbol. */
export const CORE_MEDIA_CONSTANTS: ReadonlyMap<string, Uint8Array> = new Map([
  ["_kCMTimeZero", timeBytes(ZERO_TIME)],
  ["_kCMTimeInvalid", timeBytes(INVALID_TIME)],
  ["_kCMTimeIndefinite", timeBytes(INDEFINITE_TIME)],
  ["_kCMTimePositiveInfinity", timeBytes(infinity(false))],
  ["_kCMTimeNegativeInfinity", timeBytes(infinity(true))],
  ["_kCMTimeRangeZero", timeRangeBytes(ZERO_TIME, ZERO_TIME)],
  ["_kCMTimeRangeInvalid", timeRangeBytes(INVALID_TIME, INVALID_TIME)],
  ["_kCMTimingInfoInvalid", new Uint8Array(CMSampleTimingInfoBytes)],
  ["_kCVZeroTime", new Uint8Array(CVTime.Bytes)],
  ["_kCVIndefiniteTime", indefiniteVideoTime()],
]);
export const TIME_BYTES = CMTime.Bytes;
