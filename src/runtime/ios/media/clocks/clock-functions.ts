import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { Argument as Arguments } from "../../libc/float-words";
import { doubleWide, u64 } from "../../libc/float-words";
import { timeBytes } from "../core-media-time";
import type { MediaHost } from "../objects/media-host";
import { convertScale, isNumeric } from "../time/arithmetic";
import { TIME_WORDS, timeArgument } from "../time/functions";
import { INVALID, Rounding } from "../time/rational";
import type { Time } from "../time/rational";
import { ClockStatus, SyncStatus } from "./clock-status";
import type { Clocks } from "./clocks";
import { hostTime } from "./clocks";

const WIDE_BITS = 64;
const NO_TIME = hostTime(BigInt(0));
const HOST_TIMESCALE = NO_TIME.timescale;
/** CMSyncConvertTime after its hidden result pointer. */
const ConvertWord = { Time: 1, From: 1 + TIME_WORDS, To: 1 + TIME_WORDS + 1 } as const;

/** Writes the time a function returns through its hidden result pointer. */
export function returnTime(host: MediaHost, result: number, time: Time | undefined): number {
  host.cpu.write(result, timeBytes(time ?? INVALID));
  return result;
}
/** Writes a time where the caller asked for one. */
export function storeTime(host: MediaHost, address: number, time: Time): void {
  if (address) host.cpu.write(address, timeBytes(time));
}
/** Writes a double where the caller asked for one. */
export function storeDouble(host: MediaHost, address: number, value: number): void {
  if (address) host.cpu.write(address, new Uint8Array(Float64Array.of(value).buffer));
}

/** The CMClock functions and CMAudioClockCreate. */
export function clockFunctions(
  host: MediaHost,
  clocks: Clocks,
): Record<string, CoreFoundationFunction> {
  const time = (pointer: number): Time =>
    clocks.clock(pointer)?.valid ? clocks.now(pointer) : INVALID;
  return {
    _CMClockGetHostTimeClock: () => clocks.hostClock(),
    // The page has no clock of the audio device, so this one counts host time as well.
    _CMAudioClockCreate: (a) => {
      const result = a(Argument.Second);
      if (!result) return ClockStatus.MissingRequiredParameter;
      if (allocatorDenied(host, a(0))) return ClockStatus.AllocationFailed;
      host.write(result, clocks.createClock(true));
      return ClockStatus.Ok;
    },
    _CMClockGetTime: (a) => returnTime(host, a(0), time(a(1))),
    _CMClockGetAnchorTime: (a) => {
      const [pointer, own, reference] = [a(0), a(Argument.Second), a(Argument.Third)];
      if (!pointer || !own || !reference) return ClockStatus.MissingRequiredParameter;
      if (!clocks.clock(pointer)?.valid) return ClockStatus.InvalidParameter;
      const now = time(pointer);
      storeTime(host, own, now);
      storeTime(host, reference, now);
      return ClockStatus.Ok;
    },
    _CMClockMightDrift: (a) =>
      Number(clocks.clock(a(0))?.drifts !== clocks.clock(a(Argument.Second))?.drifts),
    _CMClockInvalidate: (a) => {
      const clock = clocks.clock(a(0));
      if (clock && a(0) !== clocks.hostClock()) clock.valid = false;
    },
    _CMClockConvertHostTimeToSystemUnits: (a) => {
      const converted = convertScale(timeArgument(a, 0), HOST_TIMESCALE, Rounding.HalfAwayFromZero);
      return isNumeric(converted) ? BigInt.asUintN(WIDE_BITS, converted.value) : NO_TIME.value;
    },
    _CMClockMakeHostTimeFromSystemUnits: (a) => returnTime(host, a(0), hostTime(u64(a, 1))),
  };
}

/** The CMSync functions, which take clocks and timebases alike. */
export function syncFunctions(
  host: MediaHost,
  clocks: Clocks,
): Record<string, CoreFoundationFunction> {
  const known = (pointer: number): boolean => clocks.source(pointer) !== undefined;
  const convert = (a: Arguments): Time | undefined => {
    const [from, to] = [a(ConvertWord.From), a(ConvertWord.To)];
    return known(from) && known(to)
      ? clocks.convert(timeArgument(a, ConvertWord.Time), from, to)
      : undefined;
  };
  /** Zero as well when the reference stands still. */
  const relativeRate = (of: number, to: number): number => {
    if (!known(of) || !known(to)) return 0;
    if (of === to) return 1;
    const reference = clocks.effectiveRate(to);
    return reference ? clocks.effectiveRate(of) / reference : 0;
  };
  const drifts = (pointer: number) => clocks.clock(clocks.chain(pointer).at(-1) ?? 0)?.drifts;
  return {
    _CMSyncGetTime: (a) => returnTime(host, a(0), known(a(1)) ? clocks.now(a(1)) : INVALID),
    _CMSyncConvertTime: (a) => returnTime(host, a(0), convert(a)),
    _CMSyncGetRelativeRate: (a) => doubleWide(relativeRate(a(0), a(Argument.Second))),
    _CMSyncGetRelativeRateAndAnchorTime: (a) => {
      const [of, to] = [a(0), a(Argument.Second)];
      if (!of || !to) return SyncStatus.MissingRequiredParameter;
      if (!known(of) || !known(to)) return SyncStatus.InvalidParameter;
      storeDouble(host, a(Argument.Third), relativeRate(of, to));
      const { shown, reference } = clocks.together(of, to);
      storeTime(host, a(Argument.Fourth), shown);
      storeTime(host, a(Argument.Fifth), reference);
      return SyncStatus.Ok;
    },
    _CMSyncMightDrift: (a) => Number(drifts(a(0)) !== drifts(a(Argument.Second))),
  };
}
