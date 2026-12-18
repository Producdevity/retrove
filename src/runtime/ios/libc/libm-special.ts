const SQRT_PI = Math.sqrt(Math.PI);
const SERIES_LIMIT = 1;
const SERIES_TERMS = 40;
const FRACTION_TERMS = 300;
const ERFC_UNDERFLOW = 27;
const HALF = 0.5;
const TWO = 2;
const LANCZOS_G = 7;
const Lanczos = {
  C0: 0.99999999999980993,
  C1: 676.5203681218851,
  C2: -1259.1392167224028,
  C3: 771.32342877765313,
  C4: -176.61502916214059,
  C5: 12.507343278686905,
  C6: -0.13857109526572012,
  C7: 9.9843695780195716e-6,
  C8: 1.5056327351493116e-7,
} as const;
const LANCZOS: readonly number[] = Object.values(Lanczos);
/** Gamma of a positive integer is exact up to this argument; 171! overflows a double. */
const FACTORIAL_LIMIT = 171;
const LN_SQRT_TWO_PI = Math.log(Math.sqrt(TWO * Math.PI));

/** erf by the positive-term series e^-x^2 * sum 2^n x^(2n+1) / (2n+1)!!, accurate for |x| < 1. */
function erfSeries(x: number): number {
  let term = x,
    sum = x;
  for (let n = 0; n < SERIES_TERMS; n++) {
    term *= (TWO * x * x) / (TWO * (n + 1) + 1);
    sum += term;
  }
  return (TWO / SQRT_PI) * Math.exp(-x * x) * sum;
}

/** erfc of x >= 1 by the continued fraction e^-x^2 / sqrt(pi) / (x + (1/2) / (x + 1 / (x + ...))). */
function erfcFraction(x: number): number {
  if (x > ERFC_UNDERFLOW) return 0;
  let tail = x;
  for (let k = FRACTION_TERMS; k >= 1; k--) tail = x + k / TWO / tail;
  return Math.exp(-x * x) / SQRT_PI / tail;
}

export function erf(x: number): number {
  if (Number.isNaN(x)) return NaN;
  const magnitude = Math.abs(x);
  if (magnitude < SERIES_LIMIT) return erfSeries(x);
  const value = 1 - erfcFraction(magnitude);
  return x < 0 ? -value : value;
}

export function erfc(x: number): number {
  if (Number.isNaN(x)) return NaN;
  if (x >= SERIES_LIMIT) return erfcFraction(x);
  if (x > -SERIES_LIMIT) return 1 - erfSeries(x);
  return TWO - erfcFraction(-x);
}

/** The Lanczos series (g = 7, 9 terms) at x - 1, for x >= 0.5. */
function lanczosSum(shifted: number): number {
  let sum = Lanczos.C0;
  for (let i = 1; i < LANCZOS.length; i++) sum += (LANCZOS[i] ?? 0) / (shifted + i);
  return sum;
}

function lanczosLog(x: number): number {
  const shifted = x - 1,
    sum = lanczosSum(shifted);
  const t = shifted + LANCZOS_G + HALF;
  return LN_SQRT_TWO_PI + (shifted + HALF) * Math.log(t) - t + Math.log(sum);
}

function lanczosGamma(x: number): number {
  const shifted = x - 1,
    sum = lanczosSum(shifted);
  const t = shifted + LANCZOS_G + HALF,
    half = Math.pow(t, (shifted + HALF) / TWO);
  return Math.sqrt(TWO * Math.PI) * sum * half * Math.exp(-t) * half;
}

export function tgamma(x: number): number {
  if (Number.isNaN(x) || x === Infinity) return x;
  if (x === -Infinity) return NaN;
  if (!x) return Object.is(x, -0) ? -Infinity : Infinity;
  if (Number.isInteger(x)) {
    if (x < 0) return NaN;
    if (x > FACTORIAL_LIMIT) return Infinity;
    let factorial = 1;
    for (let n = TWO; n < x; n++) factorial *= n;
    return factorial;
  }
  if (x < HALF) return Math.PI / (Math.sin(Math.PI * x) * tgamma(1 - x));
  return lanczosGamma(x);
}

/** ln|gamma(x)| and the sign of gamma(x). */
export function lgamma(x: number): { value: number; sign: number } {
  if (Number.isNaN(x)) return { value: NaN, sign: 1 };
  if (!Number.isFinite(x)) return { value: Infinity, sign: 1 };
  if (x <= 0 && Number.isInteger(x)) return { value: Infinity, sign: Object.is(x, -0) ? -1 : 1 };
  if (x === 1 || x === TWO) return { value: 0, sign: 1 };
  if (x < HALF) {
    const sine = Math.sin(Math.PI * x);
    return {
      value: Math.log(Math.PI / Math.abs(sine)) - lanczosLog(1 - x),
      sign: sine < 0 ? -1 : 1,
    };
  }
  return { value: lanczosLog(x), sign: 1 };
}
