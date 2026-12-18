import { describe, expect, test } from "vite-plus/test";
import { read32, readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { parseTime, type BrokenDownTime } from "./strptime";
import { timeExtraImports } from "./time-extras";

const blank = (): BrokenDownTime => ({
  seconds: 0,
  minutes: 0,
  hours: 0,
  day: 0,
  month: 0,
  year: 0,
  weekday: 0,
  yearDay: 0,
  isDst: 0,
  offset: 0,
});

describe("strptime parsing", () => {
  test("ISO date and time derive weekday and day of year", () => {
    const tm = blank();
    expect(parseTime("2024-03-15T13:45:09 rest", "%Y-%m-%dT%H:%M:%S", tm)).toBe(19);
    expect(tm).toMatchObject({ year: 124, month: 2, day: 15, hours: 13, minutes: 45, seconds: 9 });
    expect([tm.weekday, tm.yearDay]).toEqual([5, 74]);
  });

  test("names are case-insensitive and accept full or abbreviated forms", () => {
    const tm = blank();
    expect(parseTime("friday, DECEMBER 5 99", "%A, %B %d %y", tm)).toBe(21);
    expect(tm).toMatchObject({ month: 11, day: 5, year: 99 });
    expect(parseTime("Sat Jan  4 2025", "%a %b %e %Y", blank())).toBe(15);
    expect(parseTime("Septe", "%b", blank())).toBe(3);
  });

  test("two-digit years pivot at 69 and %C overrides the century", () => {
    const low = blank(),
      high = blank(),
      century = blank();
    parseTime("68", "%y", low);
    parseTime("69", "%y", high);
    parseTime("19 05", "%C %y", century);
    expect([low.year, high.year, century.year]).toEqual([168, 69, 5]);
  });

  test("12-hour clock with AM and PM", () => {
    const cases: [string, number][] = [
      ["12:00 AM", 0],
      ["12:30 PM", 12],
      ["1:05 pm", 13],
      ["11:59 AM", 11],
    ];
    for (const [text, hours] of cases) {
      const tm = blank();
      expect(parseTime(text, "%I:%M %p", tm)).toBe(text.length);
      expect(tm.hours).toBe(hours);
    }
    expect(parseTime("13:00 PM", "%I:%M %p", blank())).toBeUndefined();
  });

  test("composite directives, whitespace and literal percent", () => {
    const tm = blank();
    expect(parseTime("03/15/24  14:30:00", "%D %T", tm)).toBe(18);
    expect(tm).toMatchObject({ month: 2, day: 15, year: 124, hours: 14 });
    expect(parseTime("100%", "%j%%", blank())).toBe(4);
    expect(parseTime("5x", "%d %%", blank())).toBeUndefined();
    expect(parseTime("  x", "%n%t x", blank())).toBe(3);
  });

  test("numeric ranges and mismatches fail", () => {
    expect(parseTime("32", "%d", blank())).toBeUndefined();
    expect(parseTime("13", "%m", blank())).toBeUndefined();
    expect(parseTime("61", "%S", blank())).toBeUndefined();
    expect(parseTime("abc", "%d", blank())).toBeUndefined();
    expect(parseTime("2024-01", "%Y/%m", blank())).toBeUndefined();
    expect(parseTime("x", "%Q", blank())).toBeUndefined();
  });

  test("zone offsets and names", () => {
    const tm = blank();
    expect(parseTime("+0530", "%z", tm)).toBe(5);
    expect(tm.offset).toBe(19800);
    expect(parseTime("-08:00", "%z", tm)).toBe(6);
    expect(tm.offset).toBe(-28800);
    expect(parseTime("Z", "%z", tm)).toBe(1);
    expect(tm.offset).toBe(0);
    const named = blank();
    expect(parseTime("PST rest", "%Z", named)).toBe(3);
    expect(named.zone).toBe("PST");
  });
});

describe("time imports", () => {
  function setup() {
    const bytes = new Uint8Array(0x4000);
    const cpu: GuestMemory = {
      read: (address, size) => bytes.slice(address, address + size),
      write: (address, data) => bytes.set(data, address),
    };
    let top = 0x1000;
    const alloc = (size: number): number => {
      const at = top;
      top += (size + 3) & ~3;
      return at;
    };
    const string = (text: string): number => {
      const at = alloc(text.length + 1);
      cpu.write(at, new TextEncoder().encode(text + "\0"));
      return at;
    };
    const data = new Map<string, number>();
    for (const name of ["_timezone", "_daylight"]) data.set(name, alloc(4));
    data.set("_tzname", alloc(8));
    const imports = timeExtraImports(cpu, { string }, data);
    const call = (name: string, ...args: number[]): unknown =>
      imports[name]?.((index) => args[index] ?? 0);
    return { cpu, string, alloc, data, call };
  }

  test("strptime returns the address after the match and leaves tm alone on failure", () => {
    const { cpu, string, alloc, call } = setup();
    const tm = alloc(44);
    write32(cpu, tm, 77);
    const input = string("2000-02-29 tail");
    expect(call("_strptime", input, string("%Y-%m-%d"), tm)).toBe(input + 10);
    expect(read32(cpu, tm + 12)).toBe(29);
    expect(read32(cpu, tm + 16)).toBe(1);
    expect(read32(cpu, tm + 20)).toBe(100);
    expect(read32(cpu, tm + 24)).toBe(2);
    expect(read32(cpu, tm + 28)).toBe(59);
    expect(read32(cpu, tm)).toBe(77);
    expect(call("_strptime", string("nope"), string("%Y"), tm)).toBe(0);
  });

  test("tzset refreshes the zone variables and the leap-second conversions are identities", () => {
    const { cpu, call, data } = setup();
    expect(call("_posix2time", 1234)).toBe(1234);
    expect(call("_time2posix", 5678)).toBe(5678);
    call("_tzset");
    const names = read32(cpu, data.get("_tzname") ?? 0);
    expect(readString(cpu, names).length).toBeGreaterThan(0);
    expect(read32(cpu, data.get("_daylight") ?? 0)).toBeLessThanOrEqual(1);
    call("_tzsetwall");
  });
});
