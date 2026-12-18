import { read32, type GuestMemory } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import type { GuestHeap, GuestImport } from "./guest-imports";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
const TM_YEAR_BASE = 1900;
const TEXT_BYTES = 26;
const PAD_WIDTH = 2;
const Tm = { Seconds: 0, Minutes: 1, Hours: 2, Day: 3, Month: 4, Year: 5, Weekday: 6 } as const;
const UNKNOWN = "???";
const encoder = new TextEncoder();

/** `Sun Sep 16 01:03:52 1973\n`, the asctime layout; out-of-range names print as ???. */
export function asctimeText(cpu: GuestMemory, tm: number): string {
  const field = (index: number): number => read32(cpu, tm + index * WORD_BYTES) | 0;
  const two = (value: number): string => String(value).padStart(PAD_WIDTH, "0");
  const day = DAYS[field(Tm.Weekday)] ?? UNKNOWN,
    month = MONTHS[field(Tm.Month)] ?? UNKNOWN;
  return (
    `${day} ${month} ${String(field(Tm.Day)).padStart(PAD_WIDTH, " ")} ` +
    `${two(field(Tm.Hours))}:${two(field(Tm.Minutes))}:${two(field(Tm.Seconds))} ` +
    `${field(Tm.Year) + TM_YEAR_BASE}\n`
  );
}

export interface TimeConversions {
  readonly cpu: GuestMemory;
  readonly heap: Pick<GuestHeap, "zero">;
  /** Fills a struct tm from seconds since the epoch, in local time or UTC. */
  pack(seconds: number, tm: number, local: boolean): number;
  /** The thread's scratch struct tm. */
  shared(): number;
  /** Normalises the broken-down time at tm and returns its epoch seconds, or -1 with errno set. */
  normalize(tm: number, local: boolean): number;
}

/** asctime, ctime and the timegm/timelocal inverses of gmtime and localtime. */
export function calendarTextImports(c: TimeConversions): Record<string, GuestImport> {
  let scratchText = 0;
  const write = (target: number, text: string): number => {
    c.cpu.write(target, encoder.encode(text + "\0"));
    return target;
  };
  const scratch = (): number => (scratchText ||= c.heap.zero(TEXT_BYTES));
  const ctime = (seconds: number, target: number): number =>
    write(target, asctimeText(c.cpu, c.pack(seconds, c.shared(), true)));
  return {
    _asctime: (a) => write(scratch(), asctimeText(c.cpu, a(0))),
    _asctime_r: (a) => write(a(1), asctimeText(c.cpu, a(0))),
    _ctime: (a) => ctime(read32(c.cpu, a(0)) | 0, scratch()),
    _ctime_r: (a) => ctime(read32(c.cpu, a(0)) | 0, a(1)),
    _timegm: (a) => c.normalize(a(0), false),
    _timelocal: (a) => c.normalize(a(0), true),
  };
}
