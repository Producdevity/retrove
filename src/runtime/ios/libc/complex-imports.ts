import * as complex from "./complex-math";
import type { Complex } from "./complex-math";
import { f32, floatWord, type Argument } from "./float-words";
import type { MathImport } from "./libm";

/**
 * Only float complex: iOS's APCS passes and returns complex values directly in r0-r3, and a
 * double complex result needs all four registers, which host calls cannot return.
 */
const Float = { Re: 0, Im: 1, SecondRe: 2, SecondIm: 3 } as const;
const HIGH_WORD = 32n;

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

/** C99 <complex.h> float functions. */
export function complexImports(): Record<string, MathImport> {
  const funcs: Record<string, MathImport> = {};
  for (const [name, operation] of UNARY)
    funcs[`_${name}f`] = (a) => packFloat(operation(readFloat(a, Float.Re, Float.Im)));
  const cpow: Binary = complex.cpow;
  funcs["_cpowf"] = (a) =>
    packFloat(cpow(readFloat(a, Float.Re, Float.Im), readFloat(a, Float.SecondRe, Float.SecondIm)));
  return funcs;
}
