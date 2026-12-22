import { doubleWide, f32, f64, floatWord, type Argument } from "./float-words";
import type { MathImport } from "./libm";

/** Darwin's fpclassify results. */
export const FloatClass = { NaN: 1, Infinite: 2, Zero: 3, Normal: 4, Subnormal: 5 } as const;
const MIN_NORMAL_DOUBLE = 2.2250738585072014e-308;
const MIN_NORMAL_FLOAT = 1.1754943508222875e-38;
/** math_errhandling: errors raise floating-point exceptions and leave errno alone. */
const MATH_ERREXCEPT = 2;
const DECIMAL = 10;
const FULL_TURN = 2;
const HALF = 0.5;
const QUARTER = 0.25;

function classify(x: number, minimum: number): number {
  const size = Math.abs(x);
  if (Number.isNaN(x)) return FloatClass.NaN;
  if (size === Infinity) return FloatClass.Infinite;
  if (size === 0) return FloatClass.Zero;
  return size < minimum ? FloatClass.Subnormal : FloatClass.Normal;
}
const isNegative = (x: number): boolean => x < 0 || Object.is(x, -0);

/** sin(pi x), exact at every multiple of a half. */
function sinpi(x: number): number {
  if (!Number.isFinite(x)) return NaN;
  let turn = Math.abs(x) % FULL_TURN,
    sign = isNegative(x) ? -1 : 1;
  if (turn > 1) {
    turn -= 1;
    sign = -sign;
  }
  if (turn > HALF) turn = 1 - turn;
  // Whole numbers give a zero with the argument's own sign.
  if (turn === 0) return isNegative(x) ? -0 : 0;
  return sign * (turn <= QUARTER ? Math.sin(Math.PI * turn) : Math.cos(Math.PI * (HALF - turn)));
}
function cospi(x: number): number {
  if (!Number.isFinite(x)) return NaN;
  let turn = Math.abs(x) % FULL_TURN;
  if (turn > 1) turn = FULL_TURN - turn;
  if (turn === HALF) return 0;
  const sign = turn > HALF ? -1 : 1;
  if (turn > HALF) turn = 1 - turn;
  return sign * (turn <= QUARTER ? Math.cos(Math.PI * turn) : Math.sin(Math.PI * (HALF - turn)));
}
/** Whole powers of ten come out correctly rounded. */
const exp10 = (x: number): number => (Number.isInteger(x) ? Number(`1e${x}`) : DECIMAL ** x);

const TESTS: readonly (readonly [string, (kind: number) => boolean])[] = [
  ["isnan", (kind) => kind === FloatClass.NaN],
  ["isinf", (kind) => kind === FloatClass.Infinite],
  ["isfinite", (kind) => kind > FloatClass.Infinite],
  ["isnormal", (kind) => kind === FloatClass.Normal],
];
const UNARY: readonly (readonly [string, (x: number) => number])[] = [
  ["exp10", exp10],
  ["sinpi", sinpi],
  ["cospi", cospi],
  ["tanpi", (x) => sinpi(x) / cospi(x)],
];

/** What the classification macros of math.h and its Darwin extensions call. */
export function floatClassImports(): Record<string, MathImport> {
  const double = (a: Argument) => f64(a, 0),
    single = (a: Argument) => f32(a, 0);
  const funcs: Record<string, MathImport> = {
    ___fpclassify: (a) => classify(double(a), MIN_NORMAL_DOUBLE),
    _isnan: (a) => Number(Number.isNaN(double(a))),
    _isinf: (a) => Number(Math.abs(double(a)) === Infinity),
    ___math_errhandling: () => MATH_ERREXCEPT,
  };
  // long double is double on ARM.
  for (const [suffix, read, minimum] of [
    ["f", single, MIN_NORMAL_FLOAT],
    ["d", double, MIN_NORMAL_DOUBLE],
    ["l", double, MIN_NORMAL_DOUBLE],
  ] as const) {
    funcs[`___fpclassify${suffix}`] = (a) => classify(read(a), minimum);
    const signbit: MathImport = (a) => Number(isNegative(read(a)));
    funcs[`___signbit${suffix}`] = signbit;
    funcs[`___inline_signbit${suffix}`] = signbit;
    for (const [name, matches] of TESTS) {
      const test: MathImport = (a) => Number(matches(classify(read(a), minimum)));
      funcs[`___${name}${suffix}`] = test;
      funcs[`___inline_${name}${suffix}`] = test;
    }
  }
  for (const [name, op] of UNARY) {
    funcs[`___${name}`] = (a) => doubleWide(op(double(a)));
    funcs[`___${name}f`] = (a) => floatWord(op(single(a)));
  }
  return funcs;
}
