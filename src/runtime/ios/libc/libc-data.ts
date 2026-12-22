import { write32, type GuestMemory } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import type { GuestHeap } from "./guest-imports";
import { errorText } from "./system/errno-text";

/** Highest errno + 1 in Darwin's sys_errlist. */
const SYS_NERR = 107;
const JULY = 6;
const SECONDS_PER_MINUTE = 60;
export const SIGNALS: readonly (readonly [string, string])[] = [
  ["", "Signal 0"],
  ["hup", "Hangup"],
  ["int", "Interrupt"],
  ["quit", "Quit"],
  ["ill", "Illegal instruction"],
  ["trap", "Trace/BPT trap"],
  ["abrt", "Abort trap"],
  ["emt", "EMT trap"],
  ["fpe", "Floating point exception"],
  ["kill", "Killed"],
  ["bus", "Bus error"],
  ["segv", "Segmentation fault"],
  ["sys", "Bad system call"],
  ["pipe", "Broken pipe"],
  ["alrm", "Alarm clock"],
  ["term", "Terminated"],
  ["urg", "Urgent I/O condition"],
  ["stop", "Suspended (signal)"],
  ["tstp", "Suspended"],
  ["cont", "Continued"],
  ["chld", "Child exited"],
  ["ttin", "Stopped (tty input)"],
  ["ttou", "Stopped (tty output)"],
  ["io", "I/O possible"],
  ["xcpu", "Cputime limit exceeded"],
  ["xfsz", "Filesize limit exceeded"],
  ["vtalrm", "Virtual timer expired"],
  ["prof", "Profiling timer expired"],
  ["winch", "Window size changes"],
  ["info", "Information request"],
  ["usr1", "User defined signal 1"],
  ["usr2", "User defined signal 2"],
];

interface Zone {
  /** Seconds west of UTC in standard time. */
  readonly offset: number;
  readonly daylight: boolean;
  readonly standardName: string;
  readonly daylightName: string;
}

export function localZone(now: Date): Zone {
  const january = new Date(now.getFullYear(), 0, 1),
    july = new Date(now.getFullYear(), JULY, 1);
  const standard = january.getTimezoneOffset() >= july.getTimezoneOffset() ? january : july,
    summer = standard === january ? july : january;
  const name = (date: Date): string =>
    new Intl.DateTimeFormat("en-US", { timeZoneName: "short" })
      .formatToParts(date)
      .find((part) => part.type === "timeZoneName")?.value ?? "UTC";
  const daylight = january.getTimezoneOffset() !== july.getTimezoneOffset();
  return {
    offset: standard.getTimezoneOffset() * SECONDS_PER_MINUTE,
    daylight,
    standardName: name(standard),
    daylightName: daylight ? name(summer) : name(standard),
  };
}

/** Global variables of libSystem: getopt state, time zone, errno and signal name tables. */
export function libcData(cpu: GuestMemory, heap: GuestHeap): Map<string, number> {
  const data = new Map<string, number>();
  const word = (name: string, value: number): void => {
    const address = heap.zero(WORD_BYTES);
    write32(cpu, address, value);
    data.set(name, address);
  };
  const table = (name: string, entries: readonly string[]): void => {
    const address = heap.zero(entries.length * WORD_BYTES);
    entries.forEach((text, index) => {
      write32(cpu, address + index * WORD_BYTES, heap.string(text));
    });
    data.set(name, address);
  };
  const zone = localZone(new Date());
  word("_optarg", 0);
  word("_optind", 1);
  word("_opterr", 1);
  word("_optopt", 0);
  word("_optreset", 0);
  word("_suboptarg", 0);
  word("_h_errno", 0);
  word("_getdate_err", 0);
  word("_sys_nerr", SYS_NERR);
  word("___mb_cur_max", 1);
  word("_timezone", zone.offset);
  word("_daylight", Number(zone.daylight));
  table("_tzname", [zone.standardName, zone.daylightName]);
  table(
    "_sys_errlist",
    Array.from({ length: SYS_NERR }, (_, code) => errorText(code)),
  );
  table(
    "_sys_signame",
    SIGNALS.map(([name]) => name),
  );
  table(
    "_sys_siglist",
    SIGNALS.map(([, text]) => text),
  );
  return data;
}
