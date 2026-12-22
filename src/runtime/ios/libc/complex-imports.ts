import * as complex from "./complex-math";
import type { Complex } from "./complex-math";
import { doubleWords } from "../abi/scalars";
import { GuestWords } from "../objc/host";
import { f32, f64, floatWord, type Argument } from "./float-words";

const Float = { Re: 0, Im: 1, SecondRe: 2, SecondIm: 3 } as const;
const Double = { Re: 0, Im: 2, SecondRe: 4, SecondIm: 6 } as const;
const HIGH_WORD = 32n;

type ComplexImport = (a: Argument) => bigint | GuestWords;
type Unary = (x: Complex) => Complex;
type Binary = (x: Complex, y: Complex) => Complex;

const UNARY: readonly (readonly [string, Unary])[] = [
  ["cexp", complex.cexp],
  ["clog", complex.clog],
  ["csqrt", complex.csqrt],
  ["csin", complex.csin],
  ["ccos", complex.ccos],
  ["ctan", complex.ctan],
  ["csinh", complex.csinh],
  ["ccosh", complex.ccosh],
  ["ctanh", complex.ctanh],
  ["casin", complex.casin],
  ["cacos", complex.cacos],
  ["catan", complex.catan],
  ["casinh", complex.casinh],
  ["cacosh", complex.cacosh],
  ["catanh", complex.catanh],
  ["cproj", complex.cproj],
  ["conj", complex.conj],
];

const readFloat = (a: Argument, re: number, im: number): Complex => ({
  re: f32(a, re),
  im: f32(a, im),
});
const packFloat = ({ re, im }: Complex): bigint =>
  (BigInt(floatWord(im)) << HIGH_WORD) | BigInt(floatWord(re));

const readDouble = (a: Argument, re: number, im: number): Complex => ({
  re: f64(a, re),
  im: f64(a, im),
});
/** A complex double fills all four result registers under the iOS calling convention. */
const packDouble = ({ re, im }: Complex): GuestWords =>
  new GuestWords([...doubleWords(re), ...doubleWords(im)]);

/** C99 <complex.h> as float, double and long double, which is double on ARM. */
export function complexImports(): Record<string, ComplexImport> {
  const funcs: Record<string, ComplexImport> = {};
  for (const [name, operation] of UNARY) {
    const double: ComplexImport = (a) => packDouble(operation(readDouble(a, Double.Re, Double.Im)));
    funcs[`_${name}f`] = (a) => packFloat(operation(readFloat(a, Float.Re, Float.Im)));
    funcs[`_${name}`] = double;
    funcs[`_${name}l`] = double;
  }
  const cpow: Binary = complex.cpow;
  funcs["_cpowf"] = (a) =>
    packFloat(cpow(readFloat(a, Float.Re, Float.Im), readFloat(a, Float.SecondRe, Float.SecondIm)));
  const power: ComplexImport = (a) =>
    packDouble(
      cpow(readDouble(a, Double.Re, Double.Im), readDouble(a, Double.SecondRe, Double.SecondIm)),
    );
  funcs["_cpow"] = power;
  funcs["_cpowl"] = power;
  return funcs;
}
