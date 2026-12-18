import { besselJ, besselY } from "./bessel";
import { doubleWide, f64 } from "./float-words";
import { ldexp } from "./libm-exact";
import type { MathImport } from "./libm";

const Word = { Order: 0, Argument: 1, Second: 2 } as const;
const FIRST = 0;

/** The Bessel functions of integer order, and scalb. */
export function besselImports(): Record<string, MathImport> {
  return {
    _j0: (a) => doubleWide(besselJ(0, f64(a, FIRST))),
    _j1: (a) => doubleWide(besselJ(1, f64(a, FIRST))),
    _jn: (a) => doubleWide(besselJ(a(Word.Order) | 0, f64(a, Word.Argument))),
    _y0: (a) => doubleWide(besselY(0, f64(a, FIRST))),
    _y1: (a) => doubleWide(besselY(1, f64(a, FIRST))),
    _yn: (a) => doubleWide(besselY(a(Word.Order) | 0, f64(a, Word.Argument))),
    _scalb: (a) => {
      const x = f64(a, FIRST),
        power = f64(a, Word.Second);
      return doubleWide(
        Number.isInteger(power) || !Number.isFinite(power) ? scaled(x, power) : NaN,
      );
    },
  };
}

const SCALE_LIMIT = 0x10000;

function scaled(x: number, power: number): number {
  if (Number.isNaN(power)) return NaN;
  if (power === Infinity) return x === 0 ? NaN : x * Infinity;
  if (power === -Infinity) return Number.isFinite(x) || Number.isNaN(x) ? x * 0 : NaN;
  return ldexp(x, Math.max(-SCALE_LIMIT, Math.min(SCALE_LIMIT, power)));
}
