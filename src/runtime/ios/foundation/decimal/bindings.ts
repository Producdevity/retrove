import type { FoundationHost, GuestArguments } from "../../objc/host";
import type { NumericValue } from "../numbers";
import { DECIMAL_WORDS, decimalFromWords } from "./struct";
import { decimal, decimalInteger, decimalText, parseDecimal } from "./value";
import type { DecimalValue } from "./value";
const DECIMAL_CLASS = "NSDecimalNumber";
const Word = { Bits: 32, LongLong: 64, Short: 16 } as const;
const MantissaArgument = { Exponent: 2, Negative: 3 } as const;
interface DecimalHost extends FoundationHost {
  set(pointer: number, value: NumericValue): void;
  cString(value: string): number;
  writeBytes(pointer: number, bytes: Uint8Array): void;
}
function mantissa(args: GuestArguments): DecimalValue | undefined {
  const value = BigInt(args(0) >>> 0) | (BigInt(args(1) >>> 0) << BigInt(Word.Bits));
  const exponent = Number(BigInt.asIntN(Word.Short, BigInt(args(MantissaArgument.Exponent))));
  return decimal(args(MantissaArgument.Negative) ? -value : value, exponent);
}
type Initialize = (pointer: number, value: DecimalValue | undefined) => number;
/** The decimalNumberWith… factories and their init… counterparts. */
function installInitializers(host: DecimalHost, initialize: Initialize): void {
  const define = (
    factory: boolean,
    suffix: string,
    read: (args: GuestArguments) => DecimalValue | undefined,
  ) =>
    host.method(
      DECIMAL_CLASS,
      factory,
      (factory ? "decimalNumber" : "init") + suffix,
      (receiver, args) => {
        const pointer = initialize(factory ? host.alloc(receiver) : receiver, read(args));
        return factory ? host.autorelease(pointer) : pointer;
      },
    );
  for (const factory of [true, false]) {
    for (const localized of [true, false])
      define(factory, "WithString:" + (localized ? "locale:" : ""), (args) => {
        if (localized && args(1))
          throw new Error("NSDecimalNumber localized parsing is not implemented.");
        return args(0) ? parseDecimal(host.text(args(0))) : undefined;
      });
    define(factory, "WithMantissa:exponent:isNegative:", mantissa);
    define(factory, "WithDecimal:", (args) =>
      decimalFromWords(Array.from({ length: DECIMAL_WORDS }, (_, index) => args(index))),
    );
  }
}
export function installDecimalNumbers(host: DecimalHost): {
  text(pointer: number): string | undefined;
  forget(pointer: number): void;
  /** The value of an NSDecimalNumber; undefined for NaN, or when the pointer is not a decimal. */
  value(pointer: number): DecimalValue | undefined;
  isDecimal(pointer: number): boolean;
  /** A new autoreleased NSDecimalNumber; undefined stands for NaN. */
  make(value: DecimalValue | undefined): number;
} {
  const decimalClass = host.hostClass(DECIMAL_CLASS, "NSNumber");
  const values = new Map<number, DecimalValue | undefined>();
  const initialize = (pointer: number, value: DecimalValue | undefined): number => {
    values.set(pointer, value);
    host.set(pointer, Number(decimalText(value)));
    return pointer;
  };
  installInitializers(host, initialize);
  for (const [selector, value] of [
    ["zero", decimal(BigInt(0), 0)],
    ["one", decimal(BigInt(1), 0)],
    ["notANumber", undefined],
  ] as const)
    host.method(DECIMAL_CLASS, true, selector, (cls) =>
      host.autorelease(initialize(host.alloc(cls), value)),
    );
  for (const selector of ["stringValue", "description"])
    host.method(DECIMAL_CLASS, false, selector, (self) =>
      host.string(decimalText(values.get(self))),
    );
  let encoding: number | undefined;
  host.method(DECIMAL_CLASS, false, "objCType", () => (encoding ??= host.cString("d")));
  host.method(DECIMAL_CLASS, false, "getValue:", (self, args) => {
    const bytes = new Uint8Array(Float64Array.BYTES_PER_ELEMENT);
    new DataView(bytes.buffer).setFloat64(0, Number(decimalText(values.get(self))), true);
    host.writeBytes(args(0), bytes);
  });
  for (const [selector, bits, unsigned] of [
    ["intValue", Word.Bits, false],
    ["integerValue", Word.Bits, false],
    ["longValue", Word.Bits, false],
    ["unsignedIntValue", Word.Bits, true],
    ["unsignedIntegerValue", Word.Bits, true],
    ["unsignedLongValue", Word.Bits, true],
    ["longLongValue", Word.LongLong, false],
    ["unsignedLongLongValue", Word.LongLong, true],
  ] as const)
    host.method(DECIMAL_CLASS, false, selector, (self) => {
      const value = decimalInteger(values.get(self));
      const narrowed = unsigned ? BigInt.asUintN(bits, value) : BigInt.asIntN(bits, value);
      return bits === Word.LongLong ? narrowed : Number(narrowed);
    });
  return {
    value: (pointer) => values.get(pointer),
    isDecimal: (pointer) => values.has(pointer),
    make: (value) => host.autorelease(initialize(host.alloc(decimalClass), value)),
    text: (pointer) => (values.has(pointer) ? decimalText(values.get(pointer)) : undefined),
    forget: (pointer) => {
      values.delete(pointer);
    },
  };
}
