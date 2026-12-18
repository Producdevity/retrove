const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const ABBREVIATION_LENGTH = 3;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;
const DECIMAL = 10;
const TWO_DIGITS = 2;
const THREE_DIGITS = 3;
const FOUR_DIGITS = 4;
const LAST_SECOND = 60;
const LAST_HOUR = 23;
const LAST_MINUTE = 59;
const LAST_MONTH_DAY = 31;
const LAST_YEAR_DAY = 366;
const LAST_WEEK = 53;
const LAST_WEEKDAY = 6;
const MONTHS_PER_YEAR = 12;
const HALF_DAY_HOURS = 12;
const TM_YEAR_BASE = 1900;
const CENTURY_YEARS = 100;
const PIVOT_YEAR = 69;
const MS_PER_DAY = 86400000;
const MS_PER_SECOND = 1000;

export interface BrokenDownTime {
  seconds: number;
  minutes: number;
  hours: number;
  day: number;
  month: number;
  year: number;
  weekday: number;
  yearDay: number;
  isDst: number;
  offset: number;
  /** A zone name or abbreviation that %Z accepted, if any. */
  zone?: string;
}

const COMPOSITES: Readonly<Record<string, string>> = {
  "+": "%a %b %e %H:%M:%S %Z %Y",
  c: "%a %b %e %H:%M:%S %Y",
  D: "%m/%d/%y",
  F: "%Y-%m-%d",
  R: "%H:%M",
  r: "%I:%M:%S %p",
  T: "%H:%M:%S",
  X: "%H:%M:%S",
  x: "%m/%d/%y",
};
const WHITESPACE = /\s/;
const ZONE_NAME = /^[A-Za-z]+/;
const ZONE_OFFSET = /^(?<sign>[+-])(?<hours>\d{2}):?(?<minutes>\d{2})?/;

class Parser {
  private at = 0;
  private derived = false;
  private century: number | undefined;
  constructor(
    private readonly text: string,
    private readonly tm: BrokenDownTime,
  ) {}

  get consumed(): number {
    return this.at;
  }

  private skipSpace(): void {
    while (WHITESPACE.test(this.text[this.at] ?? "x")) this.at++;
  }

  private number(width: number, low: number, high: number): number | undefined {
    this.skipSpace();
    const start = this.at;
    let value = 0;
    while (this.at - start < width && /\d/.test(this.text[this.at] ?? "")) {
      value = value * DECIMAL + Number(this.text[this.at]);
      this.at++;
    }
    return this.at > start && value >= low && value <= high ? value : undefined;
  }

  private name(names: readonly string[]): number | undefined {
    const rest = this.text.slice(this.at).toLowerCase();
    for (let index = 0; index < names.length; index++) {
      const full = names[index] ?? "";
      for (const candidate of [full, full.slice(0, ABBREVIATION_LENGTH)])
        if (rest.startsWith(candidate)) {
          this.at += candidate.length;
          return index;
        }
    }
    return undefined;
  }

  private literal(expected: string): boolean {
    if (this.text[this.at] !== expected) return false;
    this.at++;
    return true;
  }

  private zone(): boolean {
    this.skipSpace();
    const rest = this.text.slice(this.at);
    const named = ZONE_NAME.exec(rest);
    if (named) {
      this.at += named[0].length;
      this.tm.zone = named[0];
      return true;
    }
    return false;
  }

  private offset(): boolean {
    this.skipSpace();
    const rest = this.text.slice(this.at);
    if (rest.startsWith("Z")) {
      this.at++;
      this.tm.offset = 0;
      return true;
    }
    const match = ZONE_OFFSET.exec(rest);
    if (!match) return false;
    const { sign, hours, minutes: extra } = match.groups ?? {};
    const minutes = Number(hours) * MINUTES_PER_HOUR + Number(extra ?? 0);
    this.tm.offset = (sign === "-" ? -minutes : minutes) * SECONDS_PER_MINUTE;
    this.at += match[0].length;
    return true;
  }

  private meridian(): boolean {
    const word = this.text.slice(this.at, this.at + TWO_DIGITS).toLowerCase();
    if (word !== "am" && word !== "pm") return false;
    if (this.tm.hours > HALF_DAY_HOURS) return false;
    this.at += TWO_DIGITS;
    if (this.tm.hours === HALF_DAY_HOURS) this.tm.hours = 0;
    if (word === "pm") this.tm.hours += HALF_DAY_HOURS;
    return true;
  }

  private assign<
    Key extends "seconds" | "minutes" | "hours" | "day" | "year" | "yearDay" | "weekday",
  >(key: Key, value: number | undefined, adjust = 0): boolean {
    if (value === undefined) return false;
    this.tm[key] = value + adjust;
    return true;
  }

  private year(width: number, low: number, high: number): boolean {
    const value = this.number(width, low, high);
    if (value === undefined) return false;
    this.derived = true;
    this.tm.year = width === TWO_DIGITS ? this.twoDigitYear(value) : value - TM_YEAR_BASE;
    return true;
  }

  private twoDigitYear(value: number): number {
    if (this.century !== undefined) return this.century * CENTURY_YEARS + value - TM_YEAR_BASE;
    return value < PIVOT_YEAR ? value + CENTURY_YEARS : value;
  }

  private directive(code: string): boolean {
    const tm = this.tm;
    switch (code) {
      case "%":
        return this.literal("%");
      case "n":
      case "t":
        this.skipSpace();
        return true;
      case "A":
      case "a":
        return this.assign("weekday", this.name(DAY_NAMES));
      case "B":
      case "b":
      case "h": {
        const month = this.name(MONTH_NAMES);
        if (month === undefined) return false;
        tm.month = month;
        this.derived = true;
        return true;
      }
      case "C": {
        const century = this.number(TWO_DIGITS, 0, CENTURY_YEARS - 1);
        this.century = century;
        return century !== undefined;
      }
      case "d":
      case "e":
        this.derived = true;
        return this.assign("day", this.number(TWO_DIGITS, 1, LAST_MONTH_DAY));
      case "H":
      case "k":
        return this.assign("hours", this.number(TWO_DIGITS, 0, LAST_HOUR));
      case "I":
      case "l":
        return this.assign("hours", this.number(TWO_DIGITS, 1, HALF_DAY_HOURS));
      case "j":
        return this.assign("yearDay", this.number(THREE_DIGITS, 1, LAST_YEAR_DAY), -1);
      case "M":
        return this.assign("minutes", this.number(TWO_DIGITS, 0, LAST_MINUTE));
      case "m": {
        const month = this.number(TWO_DIGITS, 1, MONTHS_PER_YEAR);
        if (month === undefined) return false;
        tm.month = month - 1;
        this.derived = true;
        return true;
      }
      case "p":
      case "P":
        this.skipSpace();
        return this.meridian();
      case "S":
        return this.assign("seconds", this.number(TWO_DIGITS, 0, LAST_SECOND));
      case "s":
        return this.epoch();
      case "U":
      case "W":
        return this.number(TWO_DIGITS, 0, LAST_WEEK) !== undefined;
      case "w":
        return this.assign("weekday", this.number(1, 0, LAST_WEEKDAY));
      case "u": {
        const day = this.number(1, 1, LAST_WEEKDAY + 1);
        return this.assign("weekday", day === undefined ? undefined : day % (LAST_WEEKDAY + 1));
      }
      case "Y":
        return this.year(FOUR_DIGITS, 0, Number.MAX_SAFE_INTEGER);
      case "y":
        return this.year(TWO_DIGITS, 0, CENTURY_YEARS - 1);
      case "Z":
        return this.zone();
      case "z":
        return this.offset();
      default:
        return false;
    }
  }

  private epoch(): boolean {
    const match = /^\s*\d+/.exec(this.text.slice(this.at));
    if (!match) return false;
    this.at += match[0].length;
    const date = new Date(Number(match[0]) * MS_PER_SECOND);
    Object.assign(this.tm, {
      seconds: date.getSeconds(),
      minutes: date.getMinutes(),
      hours: date.getHours(),
      day: date.getDate(),
      month: date.getMonth(),
      year: date.getFullYear() - TM_YEAR_BASE,
    });
    this.derived = true;
    return true;
  }

  run(format: string): boolean {
    for (let index = 0; index < format.length; index++) {
      const character = format[index] ?? "";
      if (WHITESPACE.test(character)) {
        this.skipSpace();
        continue;
      }
      if (character !== "%") {
        if (!this.literal(character)) return false;
        continue;
      }
      let code = format[++index] ?? "";
      while (code === "E" || code === "O") code = format[++index] ?? "";
      const composite = COMPOSITES[code];
      if (composite ? !this.run(composite) : !this.directive(code)) return false;
    }
    return true;
  }

  /** Fills the weekday and day of the year from the date once any of year, month or day was parsed. */
  complete(): void {
    if (!this.derived) return;
    const { year, month, day } = this.tm;
    const time = Date.UTC(year + TM_YEAR_BASE, month, day);
    this.tm.weekday = new Date(time).getUTCDay();
    this.tm.yearDay = Math.round((time - Date.UTC(year + TM_YEAR_BASE, 0, 1)) / MS_PER_DAY);
  }
}

/** strptime(3): the number of characters consumed, or undefined when the input does not match. */
export function parseTime(text: string, format: string, tm: BrokenDownTime): number | undefined {
  const parser = new Parser(text, tm);
  if (!parser.run(format)) return undefined;
  parser.complete();
  return parser.consumed;
}
