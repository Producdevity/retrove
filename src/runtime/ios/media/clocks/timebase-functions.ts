import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { doubleWide, f64 } from "../../libc/float-words";
import type { MediaHost } from "../objects/media-host";
import { convertScale, isNumeric } from "../time/arithmetic";
import { TIME_WORDS, timeArgument } from "../time/functions";
import { INVALID } from "../time/rational";
import { returnTime, storeDouble, storeTime } from "./clock-functions";
import { TimebaseStatus } from "./clock-status";
import type { Clocks } from "./clocks";
import type { TimeSource } from "./timebase-model";

const DOUBLE_WORDS = 2;
const AnchorWord = { Time: 1, Master: 1 + TIME_WORDS } as const;
const RateWord = {
  Rate: 1,
  Time: 1 + DOUBLE_WORDS,
  Master: 1 + DOUBLE_WORDS + TIME_WORDS,
} as const;

function creators(host: MediaHost, clocks: Clocks): Record<string, CoreFoundationFunction> {
  const create =
    (kind: TimeSource["kind"]): CoreFoundationFunction =>
    (a) => {
      const [master, result] = [a(Argument.Second), a(Argument.Third)];
      if (!master || !result) return TimebaseStatus.MissingRequiredParameter;
      if (clocks.source(master)?.kind !== kind) return TimebaseStatus.InvalidParameter;
      if (allocatorDenied(host, a(0))) return TimebaseStatus.AllocationFailed;
      host.write(result, clocks.createTimebase(master));
      return TimebaseStatus.Ok;
    };
  const setMaster =
    (kind: TimeSource["kind"]): CoreFoundationFunction =>
    async (a) => {
      const [pointer, master] = [a(0), a(Argument.Second)];
      if (!pointer || !master) return TimebaseStatus.MissingRequiredParameter;
      if (clocks.source(master)?.kind !== kind) return TimebaseStatus.InvalidParameter;
      return (await clocks.setMaster(pointer, master))
        ? TimebaseStatus.Ok
        : TimebaseStatus.InvalidParameter;
    };
  return {
    _CMTimebaseCreateWithMasterClock: create("clock"),
    _CMTimebaseCreateWithSourceClock: create("clock"),
    _CMTimebaseCreateWithMasterTimebase: create("timebase"),
    _CMTimebaseCreateWithSourceTimebase: create("timebase"),
    _CMTimebaseSetMasterClock: setMaster("clock"),
    _CMTimebaseSetSourceClock: setMaster("clock"),
    _CMTimebaseSetMasterTimebase: setMaster("timebase"),
    _CMTimebaseSetSourceTimebase: setMaster("timebase"),
  };
}

function queries(host: MediaHost, clocks: Clocks): Record<string, CoreFoundationFunction> {
  const now = (pointer: number) => (clocks.timebase(pointer) ? clocks.now(pointer) : INVALID);
  const master = (pointer: number, kind: TimeSource["kind"]): number => {
    const found = clocks.timebase(pointer)?.master ?? 0;
    return clocks.source(found)?.kind === kind ? found : 0;
  };
  return {
    _CMTimebaseGetMaster: (a) => clocks.timebase(a(0))?.master ?? 0,
    _CMTimebaseGetMasterClock: (a) => master(a(0), "clock"),
    _CMTimebaseGetMasterTimebase: (a) => master(a(0), "timebase"),
    _CMTimebaseGetUltimateMasterClock: (a) =>
      clocks.timebase(a(0)) ? (clocks.chain(a(0)).at(-1) ?? 0) : 0,
    _CMTimebaseGetTime: (a) => returnTime(host, a(0), now(a(1))),
    _CMTimebaseGetTimeWithTimeScale: (a) =>
      returnTime(host, a(0), convertScale(now(a(1)), a(Argument.Third) | 0, a(Argument.Fourth))),
    _CMTimebaseGetRate: (a) => doubleWide(clocks.timebase(a(0))?.rate ?? 0),
    _CMTimebaseGetEffectiveRate: (a) =>
      doubleWide(clocks.timebase(a(0)) ? clocks.effectiveRate(a(0)) : 0),
    _CMTimebaseGetTimeAndRate: (a) => {
      const base = clocks.timebase(a(0));
      if (!a(0)) return TimebaseStatus.MissingRequiredParameter;
      if (!base) return TimebaseStatus.InvalidParameter;
      storeTime(host, a(Argument.Second), now(a(0)));
      storeDouble(host, a(Argument.Third), base.rate);
      return TimebaseStatus.Ok;
    },
  };
}

function setters(clocks: Clocks): Record<string, CoreFoundationFunction> {
  const refusal = (pointer: number, usable = true): number => {
    if (!pointer) return TimebaseStatus.MissingRequiredParameter;
    return usable && clocks.timebase(pointer) ? TimebaseStatus.Ok : TimebaseStatus.InvalidParameter;
  };
  return {
    _CMTimebaseSetTime: async (a) => {
      const time = timeArgument(a, 1),
        refused = refusal(a(0));
      if (!isNumeric(time)) return TimebaseStatus.MissingRequiredParameter;
      if (refused) return refused;
      await clocks.change(
        a(0),
        (base, _now, master) => Object.assign(base, { anchor: time, masterAnchor: master }),
        true,
      );
      return TimebaseStatus.Ok;
    },
    _CMTimebaseSetAnchorTime: async (a) => {
      const anchor = timeArgument(a, AnchorWord.Time),
        masterAnchor = timeArgument(a, AnchorWord.Master),
        refused = refusal(a(0), isNumeric(anchor));
      if (refused) return refused;
      // Core Media reports no error for a master time that it cannot use.
      if (!isNumeric(masterAnchor)) return TimebaseStatus.Ok;
      await clocks.change(a(0), (base) => Object.assign(base, { anchor, masterAnchor }), true);
      return TimebaseStatus.Ok;
    },
    _CMTimebaseSetRate: async (a) => {
      const rate = f64(a, 1),
        refused = refusal(a(0), Number.isFinite(rate));
      if (refused) return refused;
      await clocks.change(
        a(0),
        (base, now, master) => Object.assign(base, { rate, anchor: now, masterAnchor: master }),
        false,
      );
      return TimebaseStatus.Ok;
    },
    _CMTimebaseSetRateAndAnchorTime: async (a) => {
      const rate = f64(a, RateWord.Rate),
        anchor = timeArgument(a, RateWord.Time),
        masterAnchor = timeArgument(a, RateWord.Master),
        usable = Number.isFinite(rate) && isNumeric(anchor) && isNumeric(masterAnchor),
        refused = refusal(a(0), usable);
      if (refused) return refused;
      await clocks.change(
        a(0),
        (base) => Object.assign(base, { rate, anchor, masterAnchor }),
        true,
      );
      return TimebaseStatus.Ok;
    },
    // Notifications are posted before the call that caused them returns, so none is outstanding.
    _CMTimebaseNotificationBarrier: (a) => refusal(a(0)),
  };
}

/** The CMTimebase functions apart from those for timers. */
export const timebaseFunctions = (
  host: MediaHost,
  clocks: Clocks,
): Record<string, CoreFoundationFunction> => ({
  ...creators(host, clocks),
  ...queries(host, clocks),
  ...setters(clocks),
});
