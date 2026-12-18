import { WORD_BYTES, doubleFromBits, writeDouble } from "../../abi/scalars";
import { NOT_FOUND } from "../host/constants";
import { allocatorDenied } from "./allocator";
import { bridge, type Bridge } from "./bridge";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const CALENDAR = "NSCalendar";
const COMPONENTS = "NSDateComponents";
const CF_NOT_FOUND = -1;
const WORD_MASK = 0xffff_ffffn;
const WORD_BITS = 32n;
const NO_BITS = 0n;
/** Argument words of CFCalendarGetComponentDifference after its two doubles. */
const DifferenceWord = { Options: 5, Descriptor: 6, Pointers: 7 } as const;
const DEFAULT_YEAR = 1970;
const DEFAULT_DAY = 1;
/** An NSDate pointer, then the interval double. */
const SCRATCH_BYTES = WORD_BYTES + Float64Array.BYTES_PER_ELEMENT;
const WRAP_COMPONENTS = 1;
/** CFCalendarUnit bits, which equal NSCalendarUnit's. */
const Unit = { Year: 4, Month: 8, Day: 16, Hour: 32, Minute: 64, Second: 128 } as const;
interface Field {
  unit: number;
  name: string;
  fallback: number;
}
/** The component letters CFCalendar's variadic functions take, with what an unnamed field defaults to. */
const FIELDS: Readonly<Record<string, Field>> = {
  y: { unit: Unit.Year, name: "year", fallback: DEFAULT_YEAR },
  M: { unit: Unit.Month, name: "month", fallback: DEFAULT_DAY },
  d: { unit: Unit.Day, name: "day", fallback: DEFAULT_DAY },
  H: { unit: Unit.Hour, name: "hour", fallback: 0 },
  m: { unit: Unit.Minute, name: "minute", fallback: 0 },
  s: { unit: Unit.Second, name: "second", fallback: 0 },
};
const capitalized = (name: string): string => `${name[0]?.toUpperCase() ?? ""}${name.slice(1)}`;

/** The fields a descriptor names, or undefined when it holds a letter CFCalendar does not take. */
function describe(descriptor: string): Field[] | undefined {
  const fields: Field[] = [];
  for (const letter of descriptor) {
    const field = FIELDS[letter];
    if (!field) return undefined;
    fields.push(field);
  }
  return fields;
}

/** CFCalendar carried out by the NSCalendar it is bridged to. */
export function calendarFunctions(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const calendar = tools.cls(CALENDAR);
  const setter =
    (selector: string): CoreFoundationFunction =>
    async (a) => {
      await host.send(a(0), selector, [a(Argument.Second)]);
    };
  return {
    _CFCalendarCopyCurrent: () => tools.copy(calendar, "currentCalendar"),
    _CFCalendarCreateWithIdentifier: (a) =>
      allocatorDenied(host, a(0)) || !a(Argument.Second)
        ? 0
        : tools.copy(calendar, "calendarWithIdentifier:", [a(Argument.Second)]),
    _CFCalendarGetIdentifier: (a) => host.send(a(0), "calendarIdentifier"),
    _CFCalendarCopyLocale: (a) => tools.copy(a(0), "locale"),
    _CFCalendarCopyTimeZone: (a) => tools.copy(a(0), "timeZone"),
    _CFCalendarGetFirstWeekday: (a) => host.send(a(0), "firstWeekday"),
    _CFCalendarGetMinimumDaysInFirstWeek: (a) => host.send(a(0), "minimumDaysInFirstWeek"),
    _CFCalendarSetLocale: setter("setLocale:"),
    _CFCalendarSetTimeZone: setter("setTimeZone:"),
    _CFCalendarSetFirstWeekday: setter("setFirstWeekday:"),
    _CFCalendarSetMinimumDaysInFirstWeek: setter("setMinimumDaysInFirstWeek:"),
    ...rangeFunctions(host, tools),
    ...componentFunctions(host, tools),
  };
}

/** CFRange results come back through a pointer in the first word; kCFNotFound is -1. */
function writeRange(host: CoreFoundationHost, out: number, packed: unknown): void {
  const bits = typeof packed === "bigint" ? packed : NO_BITS;
  const location = Number(bits & WORD_MASK) | 0;
  host.write(out, location === NOT_FOUND ? CF_NOT_FOUND : location);
  host.write(out + WORD_BYTES, Number(bits >> WORD_BITS) | 0);
}

function rangeFunctions(
  host: CoreFoundationHost,
  tools: Bridge,
): Record<string, CoreFoundationFunction> {
  const extreme =
    (selector: string): CoreFoundationFunction =>
    async (a) => {
      writeRange(host, a(0), await host.send(a(Argument.Second), selector, [a(Argument.Third)]));
    };
  return {
    _CFCalendarGetMinimumRangeOfUnit: extreme("_cfMinimumRangeOfUnit:"),
    _CFCalendarGetMaximumRangeOfUnit: extreme("_cfMaximumRangeOfUnit:"),
    _CFCalendarGetRangeOfUnit: async (a) => {
      const date = await tools.date(doubleFromBits(a(Argument.Fifth), a(Argument.Sixth)));
      writeRange(
        host,
        a(0),
        await host.send(a(Argument.Second), "_cfRangeOfUnit:inUnit:forDate:", [
          a(Argument.Third),
          a(Argument.Fourth),
          date,
        ]),
      );
    },
    _CFCalendarGetOrdinalityOfUnit: async (a) =>
      host.send(a(0), "ordinalityOfUnit:inUnit:forDate:", [
        a(Argument.Second),
        a(Argument.Third),
        await tools.date(doubleFromBits(a(Argument.Fourth), a(Argument.Fifth))),
      ]),
    _CFCalendarGetTimeRangeOfUnit: async (a) => {
      const scratch = host.heap.alloc(SCRATCH_BYTES);
      try {
        const found = await host.send(a(0), "rangeOfUnit:startDate:interval:forDate:", [
          a(Argument.Second),
          scratch,
          scratch + WORD_BYTES,
          await tools.date(doubleFromBits(a(Argument.Third), a(Argument.Fourth))),
        ]);
        if (!found) return 0;
        const [startp, intervalp] = [a(Argument.Fifth), a(Argument.Sixth)];
        if (startp) writeDouble(host.write, startp, await tools.absolute(host.read(scratch)));
        for (const offset of [0, WORD_BYTES])
          if (intervalp) host.write(intervalp + offset, host.read(scratch + WORD_BYTES + offset));
        return 1;
      } finally {
        host.heap.free(scratch);
      }
    },
  };
}

interface ComponentTools {
  fieldsOf: (pointer: number) => Field[] | undefined;
  readInto: (
    result: number,
    fields: Field[],
    a: (index: number) => number,
    first: number,
  ) => Promise<void>;
  build: (fields: Field[], numbers: number[], defaults: boolean) => Promise<number>;
  values: (a: (index: number) => number, first: number, count: number) => number[];
  mask: (fields: Field[]) => number;
  storedTime: (at: number) => number;
}

function componentTools(host: CoreFoundationHost, tools: Bridge): ComponentTools {
  const components = tools.cls(COMPONENTS);
  const fieldsOf = (pointer: number): Field[] | undefined =>
    pointer ? describe(host.text(pointer)) : undefined;
  /** Each variadic argument after the descriptor is its own int pointer. */
  const readInto = async (
    result: number,
    fields: Field[],
    a: (index: number) => number,
    first: number,
  ): Promise<void> => {
    for (const [index, field] of fields.entries())
      if (a(first + index))
        host.write(a(first + index), Number(await host.send(result, field.name)) | 0);
  };
  const build = async (fields: Field[], numbers: number[], defaults: boolean): Promise<number> => {
    const made = tools.pointer(
      await host.send(tools.pointer(await host.send(components, "alloc")), "init"),
    );
    const given = new Map(fields.map((field, index) => [field.name, numbers[index] ?? 0]));
    for (const field of Object.values(FIELDS)) {
      const value = given.get(field.name) ?? (defaults ? field.fallback : undefined);
      if (value !== undefined) await host.send(made, `set${capitalized(field.name)}:`, [value]);
    }
    return made;
  };
  const values = (a: (index: number) => number, first: number, count: number): number[] =>
    Array.from({ length: count }, (_unused, index) => a(first + index) | 0);
  const mask = (fields: Field[]): number => fields.reduce((bits, field) => bits | field.unit, 0);
  const storedTime = (at: number): number =>
    doubleFromBits(host.read(at), host.read(at + WORD_BYTES));
  return { fieldsOf, readInto, build, values, mask, storedTime };
}

function componentFunctions(
  host: CoreFoundationHost,
  tools: Bridge,
): Record<string, CoreFoundationFunction> {
  const { fieldsOf, readInto, build, values, mask, storedTime } = componentTools(host, tools);
  return {
    _CFCalendarComposeAbsoluteTime: async (a) => {
      const fields = fieldsOf(a(Argument.Third));
      if (!fields || !a(Argument.Second)) return 0;
      const made = await build(fields, values(a, Argument.Fourth, fields.length), true);
      const date = tools.pointer(await host.send(a(0), "dateFromComponents:", [made]));
      await host.release(made);
      if (!date) return 0;
      writeDouble(host.write, a(Argument.Second), await tools.absolute(date));
      return 1;
    },
    _CFCalendarDecomposeAbsoluteTime: async (a) => {
      const fields = fieldsOf(a(Argument.Fourth));
      if (!fields) return 0;
      const date = await tools.date(doubleFromBits(a(Argument.Second), a(Argument.Third)));
      const result = tools.pointer(
        await host.send(a(0), "components:fromDate:", [mask(fields), date]),
      );
      await readInto(result, fields, a, Argument.Fifth);
      return 1;
    },
    _CFCalendarAddComponents: async (a) => {
      const fields = fieldsOf(a(Argument.Fourth));
      const at = a(Argument.Second);
      if (!fields || !at) return 0;
      const made = await build(fields, values(a, Argument.Fifth, fields.length), false);
      const moved = tools.pointer(
        await host.send(a(0), "dateByAddingComponents:toDate:options:", [
          made,
          await tools.date(storedTime(at)),
          a(Argument.Third) & WRAP_COMPONENTS,
        ]),
      );
      await host.release(made);
      if (!moved) return 0;
      writeDouble(host.write, at, await tools.absolute(moved));
      return 1;
    },
    _CFCalendarGetComponentDifference: async (a) => {
      const fields = fieldsOf(a(DifferenceWord.Descriptor));
      if (!fields) return 0;
      const first = await tools.date(doubleFromBits(a(Argument.Second), a(Argument.Third)));
      const second = await tools.date(doubleFromBits(a(Argument.Fourth), a(Argument.Fifth)));
      const result = tools.pointer(
        await host.send(a(0), "components:fromDate:toDate:options:", [
          mask(fields),
          first,
          second,
          a(DifferenceWord.Options) & WRAP_COMPONENTS,
        ]),
      );
      await readInto(result, fields, a, DifferenceWord.Pointers);
      return 1;
    },
  };
}
