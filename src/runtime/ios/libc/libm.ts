import { roundAway, roundEven, saturate } from "./float-rounding";
import { doubleWide, f32, f64, floatWord, type Argument } from "./float-words";
import { fma, fmaf, ilogb, ldexp, logb, nextafter, nextafterf, remquo } from "./libm-exact";
import { erf, erfc, tgamma } from "./libm-special";

export type MathImport = (a: Argument) => number | bigint;

const INT32_MAX = 0x7fff_ffff;
const INT32_MIN = -0x8000_0000;
/** A float argument takes one word, a double two; the word after a double starts at 2. */
const Word = { Second: 1, Third: 2, Fifth: 4 } as const;
const FIRST = 0;
const RADIX = 2;

const clampWord = (n: number): number =>
  Number.isNaN(n) ? 0 : Math.max(INT32_MIN, Math.min(INT32_MAX, Math.trunc(n)));
const signOf = (n: number): number => (n < 0 || Object.is(n, -0) ? -1 : 1);

const UNARY: readonly (readonly [string, (x: number) => number])[] = [
  ["acosh", Math.acosh],
  ["asinh", Math.asinh],
  ["atanh", Math.atanh],
  ["cbrt", Math.cbrt],
  ["erf", erf],
  ["erfc", erfc],
  ["exp2", (x) => RADIX ** x],
  ["expm1", Math.expm1],
  ["log1p", Math.log1p],
  ["log2", Math.log2],
  ["logb", logb],
  ["nearbyint", roundEven],
  ["rint", roundEven],
  ["tgamma", tgamma],
  ["trunc", Math.trunc],
];
const BINARY: readonly (readonly [string, (x: number, y: number) => number])[] = [
  ["copysign", (x, y) => (signOf(x) === signOf(y) ? x : -x)],
  ["fdim", (x, y) => (Number.isNaN(x) || Number.isNaN(y) ? NaN : x > y ? x - y : 0)],
  ["hypot", Math.hypot],
  ["remainder", (x, y) => remquo(x, y).value],
];

/** libm functions of their arguments alone, each as double, float (f) and long double (l = double). */
export function libmImports(): Record<string, MathImport> {
  const funcs: Record<string, MathImport> = {};
  const both = (name: string, double: MathImport, float: MathImport): void => {
    funcs[`_${name}`] = double;
    funcs[`_${name}l`] = double;
    funcs[`_${name}f`] = float;
  };
  for (const [name, op] of UNARY)
    both(
      name,
      (a) => doubleWide(op(f64(a, FIRST))),
      (a) => floatWord(op(f32(a, FIRST))),
    );
  for (const [name, op] of BINARY)
    both(
      name,
      (a) => doubleWide(op(f64(a, FIRST), f64(a, Word.Third))),
      (a) => floatWord(op(f32(a, FIRST), f32(a, Word.Second))),
    );
  both(
    "fma",
    (a) => doubleWide(fma(f64(a, FIRST), f64(a, Word.Third), f64(a, Word.Fifth))),
    (a) => floatWord(fmaf(f32(a, FIRST), f32(a, Word.Second), f32(a, Word.Third))),
  );
  both(
    "ilogb",
    (a) => ilogb(f64(a, FIRST)),
    (a) => ilogb(f32(a, FIRST)),
  );
  const next: MathImport = (a) => doubleWide(nextafter(f64(a, FIRST), f64(a, Word.Third)));
  both("nextafter", next, (a) => floatWord(nextafterf(f32(a, FIRST), f32(a, Word.Second))));
  funcs["_nexttoward"] = next;
  funcs["_nexttowardl"] = next;
  funcs["_nexttowardf"] = (a) => floatWord(nextafterf(f32(a, FIRST), f64(a, Word.Second)));
  both(
    "scalbn",
    (a) => doubleWide(ldexp(f64(a, FIRST), a(Word.Third) | 0)),
    (a) => floatWord(ldexp(f32(a, FIRST), a(Word.Second) | 0)),
  );
  both(
    "scalbln",
    (a) => doubleWide(ldexp(f64(a, FIRST), a(Word.Third) | 0)),
    (a) => floatWord(ldexp(f32(a, FIRST), a(Word.Second) | 0)),
  );
  for (const [kind, round] of [
    ["lrint", roundEven],
    ["lround", roundAway],
  ] as const)
    both(
      kind,
      (a) => clampWord(round(f64(a, FIRST))),
      (a) => clampWord(round(f32(a, FIRST))),
    );
  for (const [kind, round] of [
    ["llrint", roundEven],
    ["llround", roundAway],
  ] as const)
    both(
      kind,
      (a) => saturate(round(f64(a, FIRST)), true),
      (a) => saturate(round(f32(a, FIRST)), true),
    );
  // Complex arguments arrive as their two parts in consecutive argument slots.
  const complex = (name: string, op: (re: number, im: number) => number): void =>
    both(
      name,
      (a) => doubleWide(op(f64(a, FIRST), f64(a, Word.Third))),
      (a) => floatWord(op(f32(a, FIRST), f32(a, Word.Second))),
    );
  complex("cabs", Math.hypot);
  complex("carg", (re, im) => Math.atan2(im, re));
  complex("creal", (re) => re);
  complex("cimag", (_re, im) => im);
  both(
    "nan",
    () => doubleWide(NaN),
    () => floatWord(NaN),
  );
  return funcs;
}
