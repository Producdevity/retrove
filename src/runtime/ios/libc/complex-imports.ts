import { write32, type GuestMemory } from "../../memory/guest-memory";
import * as complex from "./complex-math";
import type { Complex } from "./complex-math";
import { f32, f64, floatWord, doubleWide, type Argument } from "./float-words";
import type { MathImport } from "./libm";

/** A complex result goes through a hidden pointer in r0; arguments follow it word by word. */
const Double = { Re: 1, Im: 3, SecondRe: 5, SecondIm: 7 } as const;
const Float = { Re: 1, Im: 2, SecondRe: 3, SecondIm: 4 } as const;
const WORD_BYTES = 4;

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

const DOUBLE_BYTES = 8;
const COMPLEX_BYTES = 16;

function storeDouble(cpu: GuestMemory, at: number, value: Complex): void {
  const bytes = new DataView(new ArrayBuffer(COMPLEX_BYTES));
  bytes.setBigUint64(0, doubleWide(value.re), true);
  bytes.setBigUint64(DOUBLE_BYTES, doubleWide(value.im), true);
  cpu.write(at, new Uint8Array(bytes.buffer));
}
function storeFloat(cpu: GuestMemory, at: number, value: Complex): void {
  write32(cpu, at, floatWord(value.re));
  write32(cpu, at + WORD_BYTES, floatWord(value.im));
}
const readDouble = (a: Argument, re: number, im: number): Complex => ({
  re: f64(a, re),
  im: f64(a, im),
});
const readFloat = (a: Argument, re: number, im: number): Complex => ({
  re: f32(a, re),
  im: f32(a, im),
});

/** C99 <complex.h> over double, float and long double (the same as double). */
export function complexImports(cpu: GuestMemory): Record<string, MathImport> {
  const funcs: Record<string, MathImport> = {};
  const register = (name: string, unary: Unary | undefined, binary: Binary | undefined): void => {
    const double: MathImport = (a) => {
      const x = readDouble(a, Double.Re, Double.Im);
      const result = binary
        ? binary(x, readDouble(a, Double.SecondRe, Double.SecondIm))
        : unary?.(x);
      if (result) storeDouble(cpu, a(0), result);
      return a(0);
    };
    const float: MathImport = (a) => {
      const x = readFloat(a, Float.Re, Float.Im);
      const result = binary ? binary(x, readFloat(a, Float.SecondRe, Float.SecondIm)) : unary?.(x);
      if (result) storeFloat(cpu, a(0), { re: Math.fround(result.re), im: Math.fround(result.im) });
      return a(0);
    };
    funcs[`_${name}`] = double;
    funcs[`_${name}l`] = double;
    funcs[`_${name}f`] = float;
  };
  for (const [name, operation] of UNARY) register(name, operation, undefined);
  register("cpow", undefined, complex.cpow);
  return funcs;
}
