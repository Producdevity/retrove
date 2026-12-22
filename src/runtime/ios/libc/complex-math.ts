/** A complex number as its real and imaginary parts. */
export interface Complex {
  readonly re: number;
  readonly im: number;
}
const z = (re: number, im: number): Complex => ({ re, im });
const HALF = 0.5;
const TWO = 2;
const ONE = z(1, 0);

const mul = (x: Complex, y: Complex): Complex =>
  z(x.re * y.re - x.im * y.im, x.re * y.im + x.im * y.re);
const sign = (n: number): number => (n < 0 || Object.is(n, -0) ? -1 : 1);
const isInfinite = (x: Complex): boolean =>
  Math.abs(x.re) === Infinity || Math.abs(x.im) === Infinity;

export const conj = (x: Complex): Complex => z(x.re, -x.im);
export const cproj = (x: Complex): Complex => (isInfinite(x) ? z(Infinity, sign(x.im) * 0) : x);

export function cexp(x: Complex): Complex {
  const scale = Math.exp(x.re);
  if (x.im === 0) return z(scale, x.im);
  return z(scale * Math.cos(x.im), scale * Math.sin(x.im));
}
const NEAR_ONE = { Low: 0.5, High: 2 } as const;
/** log |x|, through log1p near the unit circle where the logarithm would lose its digits. */
function logMagnitude(x: Complex): number {
  const magnitude = Math.hypot(x.re, x.im);
  if (magnitude <= NEAR_ONE.Low || magnitude >= NEAR_ONE.High) return Math.log(magnitude);
  const large = Math.max(Math.abs(x.re), Math.abs(x.im)),
    small = Math.min(Math.abs(x.re), Math.abs(x.im));
  return Math.log1p((large - 1) * (large + 1) + small * small) * HALF;
}
export const clog = (x: Complex): Complex => z(logMagnitude(x), Math.atan2(x.im, x.re));

export function csqrt(x: Complex): Complex {
  if (x.re === 0 && x.im === 0) return z(0, x.im);
  if (Math.abs(x.im) === Infinity) return z(Infinity, x.im);
  const magnitude = Math.hypot(x.re, x.im);
  const root = Math.sqrt((magnitude + Math.abs(x.re)) * HALF);
  if (x.re >= 0) return z(root, x.im / (TWO * root));
  return z(Math.abs(x.im) / (TWO * root), sign(x.im) * root);
}

export function cpow(base: Complex, exponent: Complex): Complex {
  if (exponent.re === 0 && exponent.im === 0) return ONE;
  if (base.re === 0 && base.im === 0) return exponent.re > 0 ? z(0, 0) : z(Infinity, 0);
  return cexp(mul(exponent, clog(base)));
}

export const csinh = (x: Complex): Complex =>
  z(Math.sinh(x.re) * Math.cos(x.im), Math.cosh(x.re) * Math.sin(x.im));
export const ccosh = (x: Complex): Complex =>
  z(Math.cosh(x.re) * Math.cos(x.im), Math.sinh(x.re) * Math.sin(x.im));
export const csin = (x: Complex): Complex =>
  z(Math.sin(x.re) * Math.cosh(x.im), Math.cos(x.re) * Math.sinh(x.im));
export const ccos = (x: Complex): Complex =>
  z(Math.cos(x.re) * Math.cosh(x.im), -Math.sin(x.re) * Math.sinh(x.im));

export function ctanh(x: Complex): Complex {
  if (Math.abs(x.re) > Math.log(Number.MAX_VALUE)) return z(sign(x.re), 0 * sign(x.im));
  const tangent = Math.tan(x.im),
    beta = 1 + tangent * tangent,
    sinh = Math.sinh(x.re),
    denominator = 1 + beta * sinh * sinh;
  return z((beta * Math.sqrt(1 + sinh * sinh) * sinh) / denominator, tangent / denominator);
}
export function ctan(x: Complex): Complex {
  const rotated = ctanh(z(-x.im, x.re));
  return z(rotated.im, -rotated.re);
}

const QUARTER = 0.25;
/** 1 - x and 1 + x; written out so that a zero imaginary part keeps the side of its cut. */
const below = (x: Complex): Complex => csqrt(z(1 - x.re, -x.im));
const above = (x: Complex): Complex => csqrt(z(1 + x.re, x.im));

// Kahan's forms, which stay accurate near zero and next to the branch cuts.
export function casin(x: Complex): Complex {
  const low = below(x),
    high = above(x);
  return z(
    Math.atan2(x.re, low.re * high.re - low.im * high.im),
    Math.asinh(low.re * high.im - low.im * high.re),
  );
}
export function cacos(x: Complex): Complex {
  const low = below(x),
    high = above(x);
  return z(TWO * Math.atan2(low.re, high.re), Math.asinh(high.re * low.im - high.im * low.re));
}
export function cacosh(x: Complex): Complex {
  const low = csqrt(z(x.re - 1, x.im)),
    high = above(x);
  return z(Math.asinh(low.re * high.re + low.im * high.im), TWO * Math.atan2(low.im, high.re));
}
export function catanh(x: Complex): Complex {
  const distance = 1 - x.re;
  return z(
    Math.log1p((TWO * TWO * x.re) / (distance * distance + x.im * x.im)) * QUARTER,
    Math.atan2(TWO * x.im, distance * (1 + x.re) - x.im * x.im) * HALF,
  );
}
const rotate = (x: Complex): Complex => z(-x.im, x.re);
const unrotate = (x: Complex): Complex => z(x.im, -x.re);
export const casinh = (x: Complex): Complex => unrotate(casin(rotate(x)));
export const catan = (x: Complex): Complex => unrotate(catanh(rotate(x)));
