import { WORD_BYTES, writeDouble } from "../../abi/scalars";
import { allocatorDenied } from "./allocator";
import { bridge } from "./bridge";
import { numberFormatterProperties } from "./number-formatter-property-functions";
import { loadNumber, storeNumber } from "./number-value";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const FORMATTER = "NSNumberFormatter";
const LOCALE = "NSLocale";
const PARSE_INTEGERS_ONLY = 1;
const CURRENCY_CODE_LENGTH = 3;
const DEFAULT_ROUNDING_INCREMENT = 0;

/** CFNumberFormatter carried out by the NSNumberFormatter it is bridged to. */
export function numberFormatterFunctions(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const formatter = tools.cls(FORMATTER);
  const parse = async (self: number, text: number, range: number, integers: boolean) => {
    const out = host.heap.alloc(WORD_BYTES);
    host.write(out, 0);
    const floats = Number(await host.send(self, "allowsFloats"));
    if (integers) await host.send(self, "setAllowsFloats:", [0]);
    try {
      const parsed = await host.send(self, "getObjectValue:forString:range:error:", [
        out,
        text,
        range,
        0,
      ]);
      return parsed ? host.read(out) : 0;
    } finally {
      if (integers) await host.send(self, "setAllowsFloats:", [floats]);
      host.heap.free(out);
    }
  };
  const format = async (self: number, number: number): Promise<number> =>
    number ? tools.copy(self, "stringFromNumber:", [number]) : 0;
  return {
    _CFNumberFormatterCreate: async (a) => {
      if (allocatorDenied(host, a(0))) return 0;
      const created = tools.pointer(await host.send(formatter, "alloc"));
      const self = tools.pointer(await host.send(created, "init"));
      const locale =
        a(Argument.Second) || tools.pointer(await host.send(tools.cls(LOCALE), "systemLocale"));
      await host.send(self, "setLocale:", [locale]);
      await host.send(self, "setNumberStyle:", [a(Argument.Third)]);
      return self;
    },
    _CFNumberFormatterGetLocale: (a) => host.send(a(0), "locale"),
    _CFNumberFormatterGetStyle: (a) => host.send(a(0), "numberStyle"),
    _CFNumberFormatterGetFormat: (a) => host.send(a(0), "format"),
    _CFNumberFormatterSetFormat: async (a) => {
      await host.send(a(0), "setFormat:", [a(Argument.Second)]);
    },
    _CFNumberFormatterCreateStringWithNumber: (a) =>
      allocatorDenied(host, a(0)) ? 0 : format(a(Argument.Second), a(Argument.Third)),
    _CFNumberFormatterCreateStringWithValue: (a) => {
      const value = loadNumber(host.cpu, a(Argument.Third), a(Argument.Fourth));
      return allocatorDenied(host, a(0)) || value === undefined
        ? 0
        : format(a(Argument.Second), host.foundation.number(value));
    },
    _CFNumberFormatterCreateNumberFromString: async (a) => {
      if (allocatorDenied(host, a(0)) || !a(Argument.Third)) return 0;
      const integers = (a(Argument.Fifth) & PARSE_INTEGERS_ONLY) !== 0;
      return host.retain(
        await parse(a(Argument.Second), a(Argument.Third), a(Argument.Fourth), integers),
      );
    },
    _CFNumberFormatterGetValueFromString: async (a) => {
      if (!a(Argument.Second)) return 0;
      const number = await parse(a(0), a(Argument.Second), a(Argument.Third), false);
      if (!number) return 0;
      const value = Number(host.foundation.unbox(number));
      return Number(
        storeNumber(host.cpu, a(Argument.Fourth), a(Argument.Fifth), value) !== undefined,
      );
    },
    _CFNumberFormatterGetDecimalInfoForCurrencyCode: decimalInfo(host),
    ...numberFormatterProperties(host),
  };
}

/** Fraction digits of a currency from Intl; the rounding increment is 0 as ICU reports it. */
function decimalInfo(host: CoreFoundationHost): CoreFoundationFunction {
  return (a) => {
    const code = a(0) ? host.text(a(0)) : "";
    if (code.length !== CURRENCY_CODE_LENGTH || !a(Argument.Second) || !a(Argument.Third)) return 0;
    try {
      const digits = new Intl.NumberFormat("en", {
        style: "currency",
        currency: code,
      }).resolvedOptions().maximumFractionDigits;
      host.write(a(Argument.Second), digits ?? 0);
      writeDouble(host.write, a(Argument.Third), DEFAULT_ROUNDING_INCREMENT);
      return 1;
    } catch {
      return 0;
    }
  };
}
