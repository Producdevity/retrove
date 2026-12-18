import { WORD_BYTES, doubleBits, doubleFromBits, writeDouble } from "../../abi/scalars";
import { bridge, type Bridge } from "./bridge";
import {
  dayOfWeek,
  dayOfYear,
  fromGregorian,
  isValidGregorian,
  toGregorian,
  weekOfYear,
  type GregorianDate,
} from "./gregorian";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

type Arguments = (index: number) => number;
const ZONE = "NSTimeZone";
const DATE = "NSDate";
const BYTE_MASK = 0xff;
const SIGNED_BYTE_LIMIT = 0x80;
const BYTE_RANGE = 0x100;
/** Where the double of a call sits after one word argument; the iOS ABI does not align doubles. */
const AFTER_OBJECT = Argument.Second;
/** CFGregorianDate packs year, then month, day, hour and minute bytes, then the seconds double. */
const GregorianWord = { Year: 0, Packed: 1, Seconds: 2 } as const;
const Shift = { Month: 0, Day: 8, Hour: 16, Minute: 24 } as const;
const doubleAt = (a: Arguments, first: number): number => doubleFromBits(a(first), a(first + 1));

const signedByte = (word: number, shift: number): number => {
  const value = (word >>> shift) & BYTE_MASK;
  return value >= SIGNED_BYTE_LIMIT ? value - BYTE_RANGE : value;
};
function readGregorian(a: Arguments): GregorianDate {
  const packed = a(GregorianWord.Packed);
  return {
    year: a(GregorianWord.Year) | 0,
    month: signedByte(packed, Shift.Month),
    day: signedByte(packed, Shift.Day),
    hour: signedByte(packed, Shift.Hour),
    minute: signedByte(packed, Shift.Minute),
    seconds: doubleAt(a, GregorianWord.Seconds),
  };
}

/** The offset a time zone applies at an absolute time; a NULL zone is GMT. */
async function zoneOffset(host: CoreFoundationHost, tools: Bridge, zone: number, at: number) {
  if (!zone) return 0;
  const result = await host.send(zone, "secondsFromGMTForDate:", [await tools.date(at)]);
  return typeof result === "number" ? result | 0 : 0;
}

function gregorianFunctions(
  host: CoreFoundationHost,
  tools: Bridge,
): Record<string, CoreFoundationFunction> {
  const local = async (a: Arguments): Promise<number> => {
    const at = doubleAt(a, 0);
    return at + (await zoneOffset(host, tools, a(Argument.Third), at));
  };
  const field =
    (read: (local: number) => number): CoreFoundationFunction =>
    async (a) =>
      read(await local(a));
  return {
    _CFAbsoluteTimeGetDayOfWeek: field(dayOfWeek),
    _CFAbsoluteTimeGetDayOfYear: field(dayOfYear),
    _CFAbsoluteTimeGetWeekOfYear: field(weekOfYear),
    _CFAbsoluteTimeGetGregorianDate: async (a) => {
      const at = doubleAt(a, AFTER_OBJECT);
      const date = toGregorian(at + (await zoneOffset(host, tools, a(Argument.Fourth), at)));
      host.write(a(0), date.year);
      host.write(
        a(0) + WORD_BYTES,
        ((date.month & BYTE_MASK) << Shift.Month) |
          ((date.day & BYTE_MASK) << Shift.Day) |
          ((date.hour & BYTE_MASK) << Shift.Hour) |
          ((date.minute & BYTE_MASK) << Shift.Minute),
      );
      writeDouble(host.write, a(0) + WORD_BYTES * GregorianWord.Seconds, date.seconds);
    },
    _CFGregorianDateGetAbsoluteTime: async (a) => {
      const guess = fromGregorian(readGregorian(a));
      const first = guess - (await zoneOffset(host, tools, a(Argument.Fifth), guess));
      return doubleBits(guess - (await zoneOffset(host, tools, a(Argument.Fifth), first)));
    },
    _CFGregorianDateIsValid: (a) => Number(isValidGregorian(readGregorian(a), a(Argument.Fifth))),
  };
}

function dateFunctions(
  host: CoreFoundationHost,
  tools: Bridge,
): Record<string, CoreFoundationFunction> {
  const { send } = host;
  return {
    _CFDateCreate: async (a) =>
      tools.owned(
        await send(tools.cls(DATE), "dateWithTimeIntervalSinceReferenceDate:", [
          a(Argument.Second),
          a(Argument.Third),
        ]),
      ),
    _CFDateGetAbsoluteTime: async (a) => doubleBits(await tools.absolute(a(0))),
    _CFDateCompare: async (a) => send(a(0), "compare:", [a(1)]),
    _CFDateGetTimeIntervalSinceDate: (a) => send(a(0), "timeIntervalSinceDate:", [a(1)]),
  };
}

/** CFTimeZone as NSTimeZone, with the offsets and transitions the calendar code already computes. */
function zoneFunctions(
  host: CoreFoundationHost,
  tools: Bridge,
): Record<string, CoreFoundationFunction> {
  const { send } = host;
  const zone = tools.cls(ZONE);
  const atDate = async (a: Arguments): Promise<number[]> => [
    await tools.date(doubleAt(a, AFTER_OBJECT)),
  ];
  const named =
    (selector: string): CoreFoundationFunction =>
    (a) =>
      tools.copy(zone, selector, a(Argument.Second) ? [a(Argument.Second)] : []);
  return {
    _CFTimeZoneCopyDefault: () => tools.copy(zone, "defaultTimeZone"),
    _CFTimeZoneCopySystem: () => tools.copy(zone, "systemTimeZone"),
    _CFTimeZoneSetDefault: (a) => send(zone, "setDefaultTimeZone:", [a(0)]),
    _CFTimeZoneResetSystem: () => send(zone, "resetSystemTimeZone"),
    _CFTimeZoneCopyKnownNames: () => tools.copy(zone, "knownTimeZoneNames"),
    _CFTimeZoneCopyAbbreviationDictionary: () => tools.copy(zone, "abbreviationDictionary"),
    _CFTimeZoneCreateWithName: async (a) => {
      const exact = await tools.copy(zone, "timeZoneWithName:", [a(Argument.Second)]);
      return exact || (a(Argument.Third) ? named("timeZoneWithAbbreviation:")(a) : 0);
    },
    _CFTimeZoneCreateWithTimeIntervalFromGMT: (a) =>
      tools.copy(zone, "timeZoneForSecondsFromGMT:", [Math.trunc(doubleAt(a, AFTER_OBJECT))]),
    _CFTimeZoneGetName: (a) => send(a(0), "name"),
    _CFTimeZoneGetSecondsFromGMT: async (a) =>
      doubleBits(await zoneOffset(host, tools, a(0), doubleAt(a, AFTER_OBJECT))),
    _CFTimeZoneIsDaylightSavingTime: async (a) =>
      send(a(0), "isDaylightSavingTimeForDate:", await atDate(a)),
    _CFTimeZoneGetDaylightSavingTimeOffset: async (a) =>
      send(a(0), "daylightSavingTimeOffsetForDate:", await atDate(a)),
    _CFTimeZoneCopyAbbreviation: async (a) =>
      tools.copy(a(0), "abbreviationForDate:", await atDate(a)),
    _CFTimeZoneGetNextDaylightSavingTimeTransition: async (a) => {
      const next = tools.pointer(
        await send(a(0), "nextDaylightSavingTimeTransitionAfterDate:", await atDate(a)),
      );
      return doubleBits(next ? await tools.absolute(next) : 0);
    },
  };
}

export function timeFunctions(host: CoreFoundationHost): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  return {
    ...dateFunctions(host, tools),
    ...gregorianFunctions(host, tools),
    ...zoneFunctions(host, tools),
  };
}
