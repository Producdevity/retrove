/** A complex number as its real and imaginary parts. */
export interface Complex {
  readonly re: number;
  readonly im: number;
}
const z = (re: number, im: number): Complex => ({ re, im });
const HALF = 0.5;
const TWO = 2;
const ONE = z(1, 0);
const I_UNIT = z(0, 1);

const add = (x: Complex, y: Complex): Complex => z(x.re + y.re, x.im + y.im);
const sub = (x: Complex, y: Complex): Complex => z(x.re - y.re, x.im - y.im);
const mul = (x: Complex, y: Complex): Complex =>
  z(x.re * y.re - x.im * y.im, x.re * y.im + x.im * y.re);
const times = (x: Complex, k: number): Complex => z(x.re * k, x.im * k);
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
export const clog = (x: Complex): Complex =>
  z(Math.log(Math.hypot(x.re, x.im)), Math.atan2(x.im, x.re));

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

export function casinh(x: Complex): Complex {
  if (x.re < 0 || Object.is(x.re, -0)) return times(casinh(times(x, -1)), -1);
  return clog(add(x, csqrt(add(mul(x, x), ONE))));
}
export const cacosh = (x: Complex): Complex =>
  clog(add(x, mul(csqrt(add(x, ONE)), csqrt(sub(x, ONE)))));
export const catanh = (x: Complex): Complex =>
  times(sub(clog(add(ONE, x)), clog(sub(ONE, x))), HALF);
const rotate = (x: Complex): Complex => mul(x, I_UNIT);
const unrotate = (x: Complex): Complex => z(x.im, -x.re);
export const casin = (x: Complex): Complex => unrotate(casinh(rotate(x)));
export const cacos = (x: Complex): Complex => sub(z(Math.PI * HALF, 0), casin(x));
export const catan = (x: Complex): Complex => unrotate(catanh(rotate(x)));
