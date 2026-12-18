import { WORD_BYTES, writeDouble } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import type { FoundationHost, GuestArguments, StructureMethod } from "../../objc/host";
import type { StructureRegistrar } from "../../objc/registrars";
import { NOT_FOUND } from "../host/constants";
import { addComponents, difference, WRAP_COMPONENTS } from "./arithmetic";
import type { ComponentValues } from "./components";
import { unitComponent } from "./gregorian";
import type { CalendarRules } from "./gregorian";
import { extremeRange, ordinality, rangeIn, unitSpan } from "./ranges";
import type { UnitRange } from "./ranges";

const CALENDAR_CLASS = "NSCalendar";
const NO_RANGE: UnitRange = { location: NOT_FOUND, length: 0 };

interface QueryHost extends FoundationHost {
  createDate(unixSeconds: number): number;
  structureMethod: StructureRegistrar;
}
interface Queries {
  rules: (calendar: number) => CalendarRules;
  seconds: (date: number) => number;
  created: (calendar: number, mask: number, fields: ComponentValues) => number;
  values: ReadonlyMap<number, ComponentValues>;
}

export function installCalendarQueries(host: QueryHost, queries: Queries): void {
  const { rules, seconds } = queries;
  host.method(CALENDAR_CLASS, false, "components:fromDate:toDate:options:", (self, args) => {
    const fields = difference(
      seconds(args(Argument.Second)),
      seconds(args(Argument.Third)),
      rules(self),
      args(Argument.First),
    );
    return queries.created(self, args(Argument.First), fields);
  });
  host.method(CALENDAR_CLASS, false, "dateByAddingComponents:toDate:options:", (self, args) => {
    const values = queries.values.get(args(Argument.First));
    if (!values) throw new Error("NSCalendar requires initialized NSDateComponents.");
    const result = addComponents(
      seconds(args(Argument.Second)),
      rules(self),
      values,
      Boolean(args(Argument.Third) & WRAP_COMPONENTS),
    );
    return result === undefined ? 0 : host.createDate(result);
  });
  host.method(CALENDAR_CLASS, false, "ordinalityOfUnit:inUnit:forDate:", (self, args) => {
    const small = unitComponent(args(Argument.First));
    const large = unitComponent(args(Argument.Second));
    return small && large
      ? ordinality(seconds(args(Argument.Third)), rules(self), small, large)
      : 0;
  });
  host.method(CALENDAR_CLASS, false, "rangeOfUnit:startDate:interval:forDate:", (self, args) => {
    const unit = unitComponent(args(Argument.First));
    const span = unit && unitSpan(seconds(args(Argument.Fourth)), rules(self), unit);
    if (!span) return 0;
    if (args(Argument.Second)) host.write(args(Argument.Second), host.createDate(span.start));
    if (args(Argument.Third))
      writeDouble(
        (address, value) => host.write(address, value),
        args(Argument.Third),
        span.end - span.start,
      );
    return 1;
  });
  const range = (implementation: (self: number, args: GuestArguments) => UnitRange | undefined) =>
    structured(implementation, host);
  const rangeIn3 = (self: number, args: GuestArguments): UnitRange | undefined => {
    const small = unitComponent(args(Argument.First));
    const large = unitComponent(args(Argument.Second));
    return small && large
      ? rangeIn(seconds(args(Argument.Third)), rules(self), small, large)
      : undefined;
  };
  host.structureMethod(CALENDAR_CLASS, false, "rangeOfUnit:inUnit:forDate:", range(rangeIn3));
  host.method(CALENDAR_CLASS, false, "_cfRangeOfUnit:inUnit:forDate:", (self, args) =>
    packed(rangeIn3(self, args)),
  );
  for (const [selector, largest] of [
    ["minimumRangeOfUnit:", false],
    ["maximumRangeOfUnit:", true],
  ] as const) {
    const extreme = (_self: number, args: GuestArguments): UnitRange | undefined => {
      const unit = unitComponent(args(Argument.First));
      return unit ? extremeRange(unit, largest) : undefined;
    };
    host.structureMethod(CALENDAR_CLASS, false, selector, range(extreme));
    host.method(CALENDAR_CLASS, false, `_cf${capitalized(selector)}`, (self, args) =>
      packed(extreme(self, args)),
    );
  }
}

const PAIR_SHIFT = 32n;
const capitalized = (name: string): string => `${name[0]?.toUpperCase() ?? ""}${name.slice(1)}`;
/** A range as one 64-bit result, location in the low word, for CFCalendar's range functions. */
function packed(range: UnitRange | undefined): bigint {
  const { location, length } = range ?? NO_RANGE;
  return (BigInt(length >>> 0) << PAIR_SHIFT) | BigInt(location >>> 0);
}

/** An NSRange-returning method; a missing range becomes {NSNotFound, 0}. */
function structured(
  run: (self: number, args: GuestArguments) => UnitRange | undefined,
  host: Pick<FoundationHost, "write">,
): StructureMethod {
  return Object.assign(
    (self: number, args: GuestArguments, destination: number) => {
      const result = run(self, args) ?? NO_RANGE;
      host.write(destination, result.location);
      host.write(destination + WORD_BYTES, result.length);
    },
    { stret: true as const },
  );
}
