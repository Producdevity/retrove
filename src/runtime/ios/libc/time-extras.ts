import {
  read32,
  readCStringBytes,
  readString,
  write32,
  type GuestMemory,
} from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import { Argument } from "../objc/host";
import { byteString } from "./byte-string";
import type { GuestHeap, GuestImport } from "./guest-imports";
import { localZone } from "./libc-data";
import { parseTime, type BrokenDownTime } from "./strptime";

const Tm = {
  Seconds: 0,
  Minutes: 1,
  Hours: 2,
  Day: 3,
  Month: 4,
  Year: 5,
  Weekday: 6,
  YearDay: 7,
  IsDst: 8,
  Offset: 9,
} as const;

function loadTime(cpu: GuestMemory, tm: number): BrokenDownTime {
  const word = (index: number): number => read32(cpu, tm + index * WORD_BYTES) | 0;
  return {
    seconds: word(Tm.Seconds),
    minutes: word(Tm.Minutes),
    hours: word(Tm.Hours),
    day: word(Tm.Day),
    month: word(Tm.Month),
    year: word(Tm.Year),
    weekday: word(Tm.Weekday),
    yearDay: word(Tm.YearDay),
    isDst: word(Tm.IsDst),
    offset: word(Tm.Offset),
  };
}

function storeTime(cpu: GuestMemory, tm: number, value: BrokenDownTime): void {
  const words: readonly [number, number][] = [
    [Tm.Seconds, value.seconds],
    [Tm.Minutes, value.minutes],
    [Tm.Hours, value.hours],
    [Tm.Day, value.day],
    [Tm.Month, value.month],
    [Tm.Year, value.year],
    [Tm.Weekday, value.weekday],
    [Tm.YearDay, value.yearDay],
    [Tm.IsDst, value.isDst],
    [Tm.Offset, value.offset],
  ];
  for (const [index, field] of words) write32(cpu, tm + index * WORD_BYTES, field);
}

/** strptime, tzset, tzsetwall, and the POSIX leap-second conversions (UTC has none here). */
export function timeExtraImports(
  cpu: GuestMemory,
  heap: Pick<GuestHeap, "string">,
  data: ReadonlyMap<string, number>,
): Record<string, GuestImport> {
  const refreshZone = (): void => {
    const zone = localZone(new Date());
    const store = (name: string, value: number): void => {
      const address = data.get(name);
      if (address) write32(cpu, address, value);
    };
    store("_timezone", zone.offset);
    store("_daylight", Number(zone.daylight));
    const names = data.get("_tzname");
    if (!names) return;
    write32(cpu, names, heap.string(zone.standardName));
    write32(cpu, names + WORD_BYTES, heap.string(zone.daylightName));
  };
  const identity: GuestImport = (a) => a(0);
  return {
    _strptime: (a) => {
      const input = byteString(readCStringBytes(cpu, a(0)));
      const tm = loadTime(cpu, a(Argument.Third));
      const used = parseTime(input, readString(cpu, a(1)), tm);
      if (used === undefined) return 0;
      storeTime(cpu, a(Argument.Third), tm);
      return a(0) + used;
    },
    _tzset: refreshZone,
    _tzsetwall: refreshZone,
    _posix2time: identity,
    _time2posix: identity,
  };
}
