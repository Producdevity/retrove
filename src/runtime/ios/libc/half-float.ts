import { roundEven } from "./float-rounding";

const Half = { ExponentShift: 10, ExponentMask: 0x1f, Fraction: 0x3ff, Sign: 0x8000 } as const;
const INFINITY_BITS = 0x7c00;
const QUIET_BIT = 0x200;
const BIAS = 15;
const ONE = Half.Fraction + 1;
const RADIX = 2;
/** Halfway between the largest finite half and the next power of two, which rounds to infinity. */
const OVERFLOW = 65_520;

/** The number a half-precision bit pattern stands for. */
export function halfValue(bits: number): number {
  const fraction = bits & Half.Fraction,
    exponent = (bits >> Half.ExponentShift) & Half.ExponentMask,
    sign = bits & Half.Sign ? -1 : 1;
  if (exponent === Half.ExponentMask) return fraction ? NaN : sign * Infinity;
  return exponent
    ? sign * (1 + fraction / ONE) * RADIX ** (exponent - BIAS)
    : sign * (fraction / ONE) * RADIX ** (1 - BIAS);
}

/** The nearest half-precision bit pattern, ties to even. */
export function halfBits(value: number): number {
  if (Number.isNaN(value)) return INFINITY_BITS | QUIET_BIT;
  const sign = value < 0 || Object.is(value, -0) ? Half.Sign : 0,
    size = Math.abs(value);
  if (size >= OVERFLOW) return sign | INFINITY_BITS;
  const exponent = Math.max(1 - BIAS, size ? Math.floor(Math.log2(size)) : 1 - BIAS);
  // A fraction that rounds up to the next power of two carries into the exponent by itself.
  const units = roundEven((size / RADIX ** exponent) * ONE);
  return sign | (((exponent + BIAS - 1) << Half.ExponentShift) + units);
}
