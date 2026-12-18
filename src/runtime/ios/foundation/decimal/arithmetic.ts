import { decimal, type DecimalValue } from "./value";

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = 2n;
const TEN = 10n;
const MANTISSA_BITS = 128n;
export const MAXIMUM_MANTISSA = (ONE << MANTISSA_BITS) - ONE;
const MAXIMUM_EXPONENT = 127;
const MINIMUM_EXPONENT = -128;
export const NO_SCALE = 32767;
/** NSRoundingMode. */
export const RoundingMode = { Plain: 0, Down: 1, Up: 2, Bankers: 3 } as const;
/** NSCalculationError. */
export const CalculationError = {
  None: 0,
  LossOfPrecision: 1,
  Underflow: 2,
  Overflow: 3,
  DivideByZero: 4,
} as const;
export interface Outcome {
  /** undefined is NaN. */
  value: DecimalValue | undefined;
  error: number;
}
const absolute = (value: bigint): bigint => (value < ZERO ? -value : value);
const pow10 = (exponent: number): bigint => TEN ** BigInt(exponent);

/** Divides by 10^digits, rounding the quotient as `mode` says; `inexact` reports a discarded remainder. */
export function shift(
  coefficient: bigint,
  digits: number,
  mode: number,
): { value: bigint; inexact: boolean } {
  const divisor = pow10(digits);
  const quotient = coefficient / divisor;
  const remainder = absolute(coefficient % divisor);
  if (!remainder) return { value: quotient, inexact: false };
  const sign = coefficient < ZERO ? -ONE : ONE;
  const twice = remainder * TWO;
  let away: boolean;
  if (mode === RoundingMode.Down) away = coefficient < ZERO;
  else if (mode === RoundingMode.Up) away = coefficient > ZERO;
  else if (twice === divisor)
    away = mode === RoundingMode.Bankers ? absolute(quotient) % TWO === ONE : true;
  else away = twice > divisor;
  return { value: away ? quotient + sign : quotient, inexact: true };
}
/** Rounds to `scale` fraction digits (negative scales round to tens, hundreds and so on). */
export function roundToScale(value: DecimalValue, scale: number, mode: number): Outcome {
  if (scale === NO_SCALE || value.exponent >= -scale)
    return { value, error: CalculationError.None };
  const { value: coefficient } = shift(value.coefficient, -scale - value.exponent, mode);
  return { value: decimal(coefficient, -scale), error: CalculationError.None };
}
/** Fits a result into 38 digits and the exponent range, rounding plain as Foundation does. */
export function fit(coefficient: bigint, exponent: number, mode: number): Outcome {
  let error: number = CalculationError.None;
  while (absolute(coefficient) > MAXIMUM_MANTISSA) {
    const reduced = shift(coefficient, 1, mode);
    coefficient = reduced.value;
    exponent++;
    if (reduced.inexact) error = CalculationError.LossOfPrecision;
  }
  if (exponent > MAXIMUM_EXPONENT) return { value: undefined, error: CalculationError.Overflow };
  if (exponent < MINIMUM_EXPONENT) {
    const reduced = shift(coefficient, MINIMUM_EXPONENT - exponent, mode);
    return { value: decimal(reduced.value, MINIMUM_EXPONENT), error: CalculationError.Underflow };
  }
  return { value: decimal(coefficient, exponent), error };
}
const align = (left: DecimalValue, right: DecimalValue): [bigint, bigint, number] => {
  const exponent = Math.min(left.exponent, right.exponent);
  return [
    left.coefficient * pow10(left.exponent - exponent),
    right.coefficient * pow10(right.exponent - exponent),
    exponent,
  ];
};
export function add(left: DecimalValue, right: DecimalValue, mode: number): Outcome {
  const [a, b, exponent] = align(left, right);
  return fit(a + b, exponent, mode);
}
export function subtract(left: DecimalValue, right: DecimalValue, mode: number): Outcome {
  const [a, b, exponent] = align(left, right);
  return fit(a - b, exponent, mode);
}
export function multiply(left: DecimalValue, right: DecimalValue, mode: number): Outcome {
  return fit(left.coefficient * right.coefficient, left.exponent + right.exponent, mode);
}
const DIVISION_DIGITS = 40;
export function divide(left: DecimalValue, right: DecimalValue, mode: number): Outcome {
  if (!right.coefficient) return { value: undefined, error: CalculationError.DivideByZero };
  const numerator = left.coefficient * pow10(DIVISION_DIGITS);
  const result = fit(
    numerator / right.coefficient,
    left.exponent - right.exponent - DIVISION_DIGITS,
    mode,
  );
  const exact = numerator % right.coefficient === ZERO;
  return exact || result.error ? result : { ...result, error: CalculationError.LossOfPrecision };
}
export function compare(left: DecimalValue, right: DecimalValue): number {
  const [a, b] = align(left, right);
  return a < b ? -1 : a > b ? 1 : 0;
}
export function power(value: DecimalValue, exponent: number, mode: number): Outcome {
  let result: Outcome = { value: decimal(ONE, 0), error: CalculationError.None };
  for (let step = 0; step < exponent && result.value; step++) {
    const next = multiply(result.value, value, mode);
    result = { value: next.value, error: result.error || next.error };
  }
  return result;
}
export function scaleByPowerOf10(value: DecimalValue, power10: number, mode: number): Outcome {
  return fit(value.coefficient, value.exponent + power10, mode);
}
