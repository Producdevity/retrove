import type { GuestArguments } from "../../objc/host";
import {
  add,
  CalculationError,
  compare,
  divide,
  MAXIMUM_MANTISSA,
  multiply,
  power,
  roundToScale,
  scaleByPowerOf10,
  shift,
  subtract,
  type Outcome,
} from "./arithmetic";
import { asScale } from "./behavior";
import { readDecimal, writeDecimal, type DecimalMemory } from "./struct";
import { decimal, decimalText, type DecimalValue } from "./value";

type Binary = (left: DecimalValue, right: DecimalValue, mode: number) => Outcome;
const BINARY: readonly [string, Binary][] = [
  ["_NSDecimalAdd", add],
  ["_NSDecimalSubtract", subtract],
  ["_NSDecimalMultiply", multiply],
  ["_NSDecimalDivide", divide],
];
const Arg = { Result: 0, Left: 1, Right: 2, Mode: 3, Amount: 2 } as const;
const NormalizeArg = { First: 0, Second: 1, Mode: 2 } as const;
const MAXIMUM_EXPONENT = 127;
const ZERO = BigInt(0);
const TEN = 10n;
const NOT_ORDERED = 1;
const CompareArg = { Left: 0, Right: 1 } as const;
const StringArg = { Decimal: 0, Locale: 1 } as const;
export interface DecimalFunctionHost extends DecimalMemory {
  string(text: string): number;
  /** The decimal separator of an NSLocale or a dictionary with NSDecimalSeparator. */
  separator(locale: number): Promise<string> | string;
}
const notANumber = (): Outcome => ({ value: undefined, error: CalculationError.None });
const magnitude = (value: bigint) => (value < ZERO ? -value : value);

/** Brings two decimals to one exponent; the one with more digits loses precision if needed. */
function normalize(
  left: DecimalValue,
  right: DecimalValue,
  mode: number,
): { left: DecimalValue; right: DecimalValue; error: number } {
  let exponent = Math.min(left.exponent, right.exponent);
  const scaled = (value: DecimalValue) =>
    value.exponent >= exponent
      ? value.coefficient * TEN ** BigInt(value.exponent - exponent)
      : ZERO;
  while (
    exponent < MAXIMUM_EXPONENT &&
    (magnitude(scaled(left)) > MAXIMUM_MANTISSA || magnitude(scaled(right)) > MAXIMUM_MANTISSA)
  )
    exponent++;
  let error: number = CalculationError.None;
  const at = (value: DecimalValue): DecimalValue => {
    if (value.exponent >= exponent) return { coefficient: scaled(value), exponent };
    const reduced = shift(value.coefficient, exponent - value.exponent, mode);
    if (reduced.inexact) error = CalculationError.LossOfPrecision;
    return { coefficient: reduced.value, exponent };
  };
  return { left: at(left), right: at(right), error };
}

/** The NSDecimal C functions; every NSDecimal is passed and returned by pointer. */
export function decimalFunctions(host: DecimalFunctionHost) {
  const read = (pointer: number) => readDecimal(host, pointer);
  const store = (pointer: number, outcome: Outcome) => {
    writeDecimal(host, pointer, outcome.value);
    return outcome.error;
  };
  const functions: Record<string, (a: GuestArguments) => unknown> = {
    _NSDecimalCopy: (a) => writeDecimal(host, a(Arg.Result), read(a(Arg.Left))),
    _NSDecimalCompact: (a) => {
      const value = read(a(Arg.Result));
      writeDecimal(host, a(Arg.Result), value && decimal(value.coefficient, value.exponent));
    },
    _NSDecimalCompare: (a) => {
      const left = read(a(CompareArg.Left)),
        right = read(a(CompareArg.Right));
      return left && right ? compare(left, right) : NOT_ORDERED;
    },
    _NSDecimalRound: (a) => {
      const value = read(a(Arg.Left));
      const scale = a(Arg.Amount) | 0;
      writeDecimal(host, a(Arg.Result), value && roundToScale(value, scale, a(Arg.Mode)).value);
    },
    _NSDecimalNormalize: (a) => {
      const left = read(a(NormalizeArg.First)),
        right = read(a(NormalizeArg.Second));
      if (!left || !right) return CalculationError.None;
      const result = normalize(left, right, a(NormalizeArg.Mode));
      writeDecimal(host, a(NormalizeArg.First), result.left);
      writeDecimal(host, a(NormalizeArg.Second), result.right);
      return result.error;
    },
    _NSDecimalPower: (a) => {
      const value = read(a(Arg.Left));
      return store(
        a(Arg.Result),
        value ? power(value, a(Arg.Amount) >>> 0, a(Arg.Mode)) : notANumber(),
      );
    },
    _NSDecimalMultiplyByPowerOf10: (a) => {
      const value = read(a(Arg.Left));
      return store(
        a(Arg.Result),
        value ? scaleByPowerOf10(value, asScale(a(Arg.Amount)), a(Arg.Mode)) : notANumber(),
      );
    },
    _NSDecimalString: async (a) => {
      const text = decimalText(read(a(StringArg.Decimal)));
      const locale = a(StringArg.Locale);
      return host.string(locale ? text.replace(".", await host.separator(locale)) : text);
    },
  };
  for (const [name, operation] of BINARY)
    functions[name] = (a) => {
      const left = read(a(Arg.Left)),
        right = read(a(Arg.Right));
      return store(
        a(Arg.Result),
        left && right ? operation(left, right, a(Arg.Mode)) : notANumber(),
      );
    };
  return functions;
}
