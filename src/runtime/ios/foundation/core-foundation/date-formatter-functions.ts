import { WORD_BYTES, doubleFromBits, writeDouble } from "../../abi/scalars";
import { allocatorDenied } from "./allocator";
import { bridge } from "./bridge";
import { dateFormatterProperties } from "./date-formatter-property-functions";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const FORMATTER = "NSDateFormatter";
const LOCALE = "NSLocale";
/** CFDateFormatter carried out by the NSDateFormatter it is bridged to. */
export function dateFormatterFunctions(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const formatter = tools.cls(FORMATTER);
  const stringFrom = async (self: number, date: number): Promise<number> =>
    date ? tools.copy(self, "stringFromDate:", [date]) : 0;
  const parse = async (self: number, text: number, range: number): Promise<number> => {
    const out = host.heap.alloc(WORD_BYTES);
    host.write(out, 0);
    try {
      const parsed = await host.send(self, "getObjectValue:forString:range:error:", [
        out,
        text,
        range,
        0,
      ]);
      return parsed ? host.read(out) : 0;
    } finally {
      host.heap.free(out);
    }
  };
  return {
    _CFDateFormatterCreate: async (a) => {
      if (allocatorDenied(host, a(0))) return 0;
      const created = tools.pointer(await host.send(formatter, "alloc"));
      const self = tools.pointer(await host.send(created, "init"));
      const locale =
        a(Argument.Second) || tools.pointer(await host.send(tools.cls(LOCALE), "systemLocale"));
      await host.send(self, "setLocale:", [locale]);
      await host.send(self, "setDateStyle:", [a(Argument.Third)]);
      await host.send(self, "setTimeStyle:", [a(Argument.Fourth)]);
      return self;
    },
    _CFDateFormatterGetLocale: (a) => host.send(a(0), "locale"),
    _CFDateFormatterGetDateStyle: (a) => host.send(a(0), "dateStyle"),
    _CFDateFormatterGetTimeStyle: (a) => host.send(a(0), "timeStyle"),
    _CFDateFormatterGetFormat: (a) => host.send(a(0), "dateFormat"),
    _CFDateFormatterSetFormat: async (a) => {
      await host.send(a(0), "setDateFormat:", [a(Argument.Second)]);
    },
    _CFDateFormatterCreateDateFormatFromTemplate: (a) =>
      allocatorDenied(host, a(0)) || !a(Argument.Second)
        ? 0
        : tools.copy(formatter, "dateFormatFromTemplate:options:locale:", [
            a(Argument.Second),
            a(Argument.Third),
            a(Argument.Fourth),
          ]),
    _CFDateFormatterCreateStringWithDate: async (a) =>
      allocatorDenied(host, a(0)) ? 0 : stringFrom(a(Argument.Second), a(Argument.Third)),
    _CFDateFormatterCreateStringWithAbsoluteTime: async (a) =>
      allocatorDenied(host, a(0))
        ? 0
        : stringFrom(
            a(Argument.Second),
            await tools.date(doubleFromBits(a(Argument.Third), a(Argument.Fourth))),
          ),
    _CFDateFormatterCreateDateFromString: async (a) => {
      if (allocatorDenied(host, a(0)) || !a(Argument.Third)) return 0;
      return host.retain(await parse(a(Argument.Second), a(Argument.Third), a(Argument.Fourth)));
    },
    _CFDateFormatterGetAbsoluteTimeFromString: async (a) => {
      if (!a(Argument.Second)) return 0;
      const date = await parse(a(0), a(Argument.Second), a(Argument.Third));
      if (!date) return 0;
      if (a(Argument.Fourth))
        writeDouble(host.write, a(Argument.Fourth), await tools.absolute(date));
      return 1;
    },
    ...dateFormatterProperties(host),
  };
}
