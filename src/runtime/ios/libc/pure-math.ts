import { doubleWide, f32, f64, floatWord, i64, u64, type Argument } from "./float-words";
import { roundAway, saturate } from "./float-rounding";
import { floatClassImports } from "./float-classes";
import { integerHelperImports } from "./integer-helpers";
import { libmImports } from "./libm";

export { doubleWide, f32, floatWord, type Argument };
/** A libSystem or compiler-rt function of its argument words alone: no memory, no thread state. */
export type PureImport = (a: Argument) => number | bigint;

const FLOAT_MANTISSA_BITS = 24;
const WIDE_BITS = 64;
const ZERO = 0n;
const ONE = 1n;
const RADIX = 2;
/** A 64-bit argument takes two words: the second one starts at word 2. */
const SECOND_WIDE = 2;

/** Rounds a 64-bit integer to single precision with ties to even, as compiler-rt does. */
function intFloat(value: bigint): number {
  const negative = value < ZERO;
  const magnitude = negative ? -value : value;
  const shift = magnitude.toString(RADIX).length - FLOAT_MANTISSA_BITS;
  if (shift <= 0) return floatWord(Number(value));
  const n = BigInt(shift),
    half = ONE << (n - ONE);
  let rounded = magnitude >> n;
  const remainder = magnitude - (rounded << n);
  if (remainder > half || (remainder === half && rounded & ONE)) rounded++;
  return floatWord((negative ? -1 : 1) * Number(rounded) * RADIX ** shift);
}
export function exactDivide(a: number, b: number): number {
  if (!b) throw new Error("Guest integer division by zero");
  return Math.trunc(a / b);
}
const UNARY: readonly (readonly [string, (x: number) => number])[] = [
  ["acos", Math.acos],
  ["asin", Math.asin],
  ["atan", Math.atan],
  ["ceil", Math.ceil],
  ["cos", Math.cos],
  ["cosh", Math.cosh],
  ["exp", Math.exp],
  ["floor", Math.floor],
  ["log", Math.log],
  ["log10", Math.log10],
  ["round", roundAway],
  ["sin", Math.sin],
  ["sinh", Math.sinh],
  ["tan", Math.tan],
  ["tanh", Math.tanh],
  ["sqrt", Math.sqrt],
  ["fabs", Math.abs],
];
const BINARY: readonly (readonly [string, (x: number, y: number) => number])[] = [
  ["atan2", Math.atan2],
  // C answers 1 for these two bases even with an exponent that is infinite or not a number.
  ["pow", (x, y) => (x === 1 || (x === -1 && Math.abs(y) === Infinity) ? 1 : x ** y)],
  ["fmod", (x, y) => x % y],
  ["fmax", (x, y) => (Number.isNaN(x) ? y : Number.isNaN(y) ? x : Math.max(x, y))],
  ["fmin", (x, y) => (Number.isNaN(x) ? y : Number.isNaN(y) ? x : Math.min(x, y))],
];

/** libm and compiler-rt imports that any thread can run, keyed by symbol. */
export function pureMathImports(): Record<string, PureImport> {
  const funcs: Record<string, PureImport> = {
    ___divdi3: (a) => BigInt.asUintN(WIDE_BITS, i64(a, 0) / i64(a, SECOND_WIDE)),
    ___moddi3: (a) => BigInt.asUintN(WIDE_BITS, i64(a, 0) % i64(a, SECOND_WIDE)),
    ___udivdi3: (a) => u64(a, 0) / u64(a, SECOND_WIDE),
    ___umoddi3: (a) => u64(a, 0) % u64(a, SECOND_WIDE),
    ___divsi3: (a) => exactDivide(a(0) | 0, a(1) | 0) >>> 0,
    ___udivsi3: (a) => exactDivide(a(0) >>> 0, a(1) >>> 0) >>> 0,
    ___modsi3: (a) => {
      const x = a(0) | 0,
        y = a(1) | 0;
      return (x - y * exactDivide(x, y)) >>> 0;
    },
    ___umodsi3: (a) => {
      const x = a(0) >>> 0,
        y = a(1) >>> 0;
      return (x - y * exactDivide(x, y)) >>> 0;
    },
    ___floatdidf: (a) => doubleWide(Number(i64(a, 0))),
    ___floatundidf: (a) => doubleWide(Number(u64(a, 0))),
    ___floatdisf: (a) => intFloat(i64(a, 0)),
    ___floatundisf: (a) => intFloat(u64(a, 0)),
    ___fixdfdi: (a) => saturate(f64(a, 0), true),
    ___fixsfdi: (a) => saturate(f32(a, 0), true),
    ___fixunsdfdi: (a) => saturate(f64(a, 0), false),
    ___fixunssfdi: (a) => saturate(f32(a, 0), false),
    ...libmImports(),
    ...floatClassImports(),
    ...integerHelperImports(),
  };
  for (const [name, op] of UNARY) {
    const double: PureImport = (a) => doubleWide(op(f64(a, 0)));
    funcs["_" + name] = double;
    funcs["_" + name + "l"] = double;
    funcs["_" + name + "f"] = (a) => floatWord(op(f32(a, 0)));
  }
  for (const [name, op] of BINARY) {
    const double: PureImport = (a) => doubleWide(op(f64(a, 0), f64(a, SECOND_WIDE)));
    funcs["_" + name] = double;
    funcs["_" + name + "l"] = double;
    funcs["_" + name + "f"] = (a) => floatWord(op(f32(a, 0), f32(a, 1)));
  }
  return funcs;
}
