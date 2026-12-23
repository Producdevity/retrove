import { ExceptionName, GuestRaise } from "../foundation/exceptions";
import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { holdCopy, type ServiceHost } from "../services/host";

const DAY = "EKRecurrenceDayOfWeek";
const END = "EKRecurrenceEnd";
const RULE = "EKRecurrenceRule";
const LAST_WEEK = 53;
const DAYS = 7;
/** The arrays of the long initializer, in the order of its arguments after the interval. */
const RULE_LISTS = [
  "daysOfTheWeek",
  "daysOfTheMonth",
  "monthsOfTheYear",
  "weeksOfTheYear",
  "daysOfTheYear",
  "setPositions",
] as const;

function refuse(reason: string): never {
  throw new GuestRaise(ExceptionName.InvalidArgument, reason);
}
/** Values that cannot change are their own copies. */
function copiesItself(host: ServiceHost, className: string): void {
  host.method(className, false, "copyWithZone:", (self) => host.retain(self));
}

function installDay(host: ServiceHost): void {
  host.hostClass(DAY, "NSObject");
  const values = installInstanceValues(host, DAY, {});
  const fill = (self: number, day: number, week: number): number => {
    if (day < 1 || day > DAYS) refuse(`Invalid day of the week: ${day}`);
    if (Math.abs(week | 0) > LAST_WEEK) refuse(`Invalid week number: ${week | 0}`);
    values.set(self, "dayOfTheWeek", day);
    values.set(self, "weekNumber", week | 0);
    return self;
  };
  for (const name of ["dayOfTheWeek", "weekNumber"])
    host.method(DAY, false, name, (self) => values.get(self, name));
  host.method(DAY, true, "dayOfWeek:", (self, args) =>
    host.autorelease(fill(host.alloc(self), args(Argument.First), 0)),
  );
  host.method(DAY, true, "dayOfWeek:weekNumber:", (self, args) =>
    host.autorelease(fill(host.alloc(self), args(Argument.First), args(Argument.Second))),
  );
  host.method(DAY, false, "initWithDayOfTheWeek:weekNumber:", (self, args) =>
    fill(self, args(Argument.First), args(Argument.Second)),
  );
  copiesItself(host, DAY);
}

/** A recurrence ends at a date or after a count; the one it does not use is nil or 0. */
function installEnd(host: ServiceHost): void {
  host.hostClass(END, "NSObject");
  const values = installInstanceValues(host, END, {});
  host.method(END, false, "endDate", (self) => values.get(self, "endDate"));
  host.method(END, false, "occurrenceCount", (self) => values.get(self, "occurrenceCount"));
  host.method(END, true, "recurrenceEndWithEndDate:", async (self, args) => {
    if (!args(Argument.First)) refuse("A recurrence end needs an end date");
    const end = host.autorelease(host.alloc(self));
    await holdCopy(host, values, end, "endDate", args(Argument.First));
    return end;
  });
  host.method(END, true, "recurrenceEndWithOccurrenceCount:", (self, args) => {
    if (!args(Argument.First)) refuse("A recurrence end needs at least one occurrence");
    const end = host.autorelease(host.alloc(self));
    values.set(end, "occurrenceCount", args(Argument.First));
    return end;
  });
  copiesItself(host, END);
}

function installRule(host: ServiceHost): void {
  host.hostClass(RULE, "NSObject");
  const values = installInstanceValues(host, RULE, { objects: ["recurrenceEnd"] });
  const fill = async (
    self: number,
    [frequency, interval, end]: readonly [number, number, number],
  ): Promise<number> => {
    if ((interval | 0) < 1) refuse("The interval of a recurrence must be greater than 0");
    values.set(self, "frequency", frequency);
    values.set(self, "interval", interval);
    await values.hold(self, "recurrenceEnd", end);
    return self;
  };
  host.method(RULE, false, "initRecurrenceWithFrequency:interval:end:", (self, args) =>
    fill(self, [args(Argument.First), args(Argument.Second), args(Argument.Third)]),
  );
  const [firstList, end] = [Argument.Third, Argument.Third + RULE_LISTS.length];
  host.method(
    RULE,
    false,
    `initRecurrenceWithFrequency:interval:${RULE_LISTS.join(":")}:end:`,
    async (self, args) => {
      for (const [index, name] of RULE_LISTS.entries())
        await holdCopy(host, values, self, name, args(firstList + index));
      return fill(self, [args(Argument.First), args(Argument.Second), args(end)]);
    },
  );
  for (const name of [...RULE_LISTS, "frequency", "interval"])
    host.method(RULE, false, name, (self) => values.get(self, name));
  // 0 stands for the calendar's own first day.
  host.method(RULE, false, "firstDayOfTheWeek", () => 0);
  host.method(RULE, false, "calendarIdentifier", () => host.string("gregorian"));
}

/** How a calendar item repeats. */
export function installRecurrence(host: ServiceHost): void {
  installDay(host);
  installEnd(host);
  installRule(host);
}
