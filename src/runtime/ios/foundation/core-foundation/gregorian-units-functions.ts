import { WORD_BYTES, doubleBits, doubleFromBits, writeDouble } from "../../abi/scalars";
import type { Bridge } from "./bridge";
import { UnitFlag, daysInMonth, fromGregorian, toGregorian, type GregorianDate } from "./gregorian";
import { zoneOffset } from "./zone-offset";
import { type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const SECONDS_PER_DAY = 86_400;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_MINUTE = 60;
const MONTHS_PER_YEAR = 12;
/** Argument words of the iOS ABI: the double and the by-value struct are not padded. */
const AddWord = {
  At: 0,
  Zone: 2,
  Years: 3,
  Months: 4,
  Days: 5,
  Hours: 6,
  Minutes: 7,
  Seconds: 8,
} as const;
/** The struct result comes back through a pointer in the first word. */
const DifferenceWord = { Out: 0, First: 1, Second: 3, Zone: 5, Flags: 6 } as const;
/** CFGregorianUnits: five int32 fields, then the seconds double at offset 20. */
const SECONDS_FIELD = 5;
const UNITS_ORDER = [
  [UnitFlag.Years, "years"],
  [UnitFlag.Months, "months"],
  [UnitFlag.Days, "days"],
  [UnitFlag.Hours, "hours"],
  [UnitFlag.Minutes, "minutes"],
] as const;

interface Units {
  years: number;
  months: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}
type Offset = (at: number) => Promise<number>;
const emptyUnits = (): Units => ({
  years: 0,
  months: 0,
  days: 0,
  hours: 0,
  minutes: 0,
  seconds: 0,
});

async function toAbsolute(offset: Offset, wall: GregorianDate): Promise<number> {
  const guess = fromGregorian(wall);
  return guess - (await offset(guess - (await offset(guess))));
}

/** CFAbsoluteTimeAddGregorianUnits: calendar units move wall-clock time, the rest is elapsed time. */
export async function addUnits(offset: Offset, at: number, units: Units): Promise<number> {
  const wall = toGregorian(at + (await offset(at)));
  const months = wall.month - 1 + (units.months % MONTHS_PER_YEAR);
  const carry = Math.floor(months / MONTHS_PER_YEAR);
  wall.year += units.years + Math.trunc(units.months / MONTHS_PER_YEAR) + carry;
  wall.month = months - carry * MONTHS_PER_YEAR + 1;
  wall.day = Math.min(wall.day, daysInMonth(wall.year, wall.month));
  const base = await toAbsolute(offset, wall);
  const moved = base + units.days * SECONDS_PER_DAY;
  const shifted = units.days ? moved + (await offset(base)) - (await offset(moved)) : moved;
  return (
    shifted + units.hours * SECONDS_PER_HOUR + units.minutes * SECONDS_PER_MINUTE + units.seconds
  );
}

/** The largest count of one unit that, added to the accumulated units, does not pass `target`. */
async function largestCount(
  add: (count: number) => Promise<number>,
  estimate: number,
  target: number,
): Promise<number> {
  let count = estimate;
  while (count > 0 && (await add(count)) > target) count -= 1;
  while ((await add(count + 1)) <= target) count += 1;
  return count;
}

function estimateOf(
  unit: string,
  span: { from: GregorianDate; to: GregorianDate; years: number; elapsed: number },
): number {
  const { from, to, elapsed } = span;
  switch (unit) {
    case "years":
      return to.year - from.year;
    case "months":
      return (to.year - from.year - span.years) * MONTHS_PER_YEAR + to.month - from.month;
    case "days":
      return Math.floor(elapsed / SECONDS_PER_DAY);
    case "hours":
      return Math.floor(elapsed / SECONDS_PER_HOUR);
    default:
      return Math.floor(elapsed / SECONDS_PER_MINUTE);
  }
}

/** CFAbsoluteTimeGetDifferenceAsGregorianUnits, for the units `flags` ask for. */
export async function differenceUnits(
  offset: Offset,
  first: number,
  second: number,
  flags: number,
): Promise<Units> {
  const [start, end, sign] = second < first ? [second, first, -1] : [first, second, 1];
  const answer = emptyUnits();
  const wallStart = toGregorian(start + (await offset(start)));
  const wallEnd = toGregorian(end + (await offset(end)));
  for (const [flag, unit] of UNITS_ORDER) {
    if (!(flags & flag)) continue;
    const base = await addUnits(offset, start, answer);
    const estimate = estimateOf(unit, {
      from: wallStart,
      to: wallEnd,
      years: answer.years,
      elapsed: end - base,
    });
    answer[unit] = await largestCount(
      (count) => addUnits(offset, start, { ...answer, [unit]: count }),
      Math.max(estimate, 0),
      end,
    );
  }
  if (flags & UnitFlag.Seconds) answer.seconds = end - (await addUnits(offset, start, answer));
  return {
    years: answer.years * sign,
    months: answer.months * sign,
    days: answer.days * sign,
    hours: answer.hours * sign,
    minutes: answer.minutes * sign,
    seconds: answer.seconds * sign || 0,
  };
}

export function gregorianUnitFunctions(
  host: CoreFoundationHost,
  tools: Bridge,
): Record<string, CoreFoundationFunction> {
  const offsetFor =
    (zone: number): Offset =>
    (at) =>
      zoneOffset(host, tools, zone, at);
  return {
    _CFAbsoluteTimeAddGregorianUnits: async (a) => {
      const units: Units = {
        years: a(AddWord.Years) | 0,
        months: a(AddWord.Months) | 0,
        days: a(AddWord.Days) | 0,
        hours: a(AddWord.Hours) | 0,
        minutes: a(AddWord.Minutes) | 0,
        seconds: doubleFromBits(a(AddWord.Seconds), a(AddWord.Seconds + 1)),
      };
      const at = doubleFromBits(a(AddWord.At), a(AddWord.At + 1));
      return doubleBits(await addUnits(offsetFor(a(AddWord.Zone)), at, units));
    },
    _CFAbsoluteTimeGetDifferenceAsGregorianUnits: async (a) => {
      const answer = await differenceUnits(
        offsetFor(a(DifferenceWord.Zone)),
        doubleFromBits(a(DifferenceWord.First), a(DifferenceWord.First + 1)),
        doubleFromBits(a(DifferenceWord.Second), a(DifferenceWord.Second + 1)),
        a(DifferenceWord.Flags),
      );
      const out = a(DifferenceWord.Out);
      [answer.years, answer.months, answer.days, answer.hours, answer.minutes].forEach(
        (value, index) => host.write(out + index * WORD_BYTES, value),
      );
      writeDouble(host.write, out + SECONDS_FIELD * WORD_BYTES, answer.seconds);
    },
  };
}
