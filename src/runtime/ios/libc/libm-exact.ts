import { doubleWide } from "./float-words";

const ZERO = 0n;
const ONE = 1n;
const TWO = 2n;
const MANTISSA_BITS = 52n;
const EXPONENT_BITS = 11n;
const EXPONENT_MASK = 0x7ffn;
const MANTISSA_MASK = (ONE << MANTISSA_BITS) - ONE;
const IMPLICIT_BIT = ONE << MANTISSA_BITS;
const EXPONENT_BIAS = 1075;
const MIN_QUANTUM_EXPONENT = -1074;
const RADIX = 2;
const ODD = ONE;
const LOW_BITS = 7n;
const INT_MIN = -0x8000_0000;
const INT_MAX = 0x7fff_ffff;
const MAX_EXPONENT = 1023;
const MIN_EXPONENT = -1022;
/** ldexp steps through intermediate scales so 2**n never overflows or underflows on its own. */
const SCALE_DOWN = -969;
const EXPONENT_CLAMP = 2200;
const SCALE_STEPS = 2;
const SIGN_BIT = ONE << (MANTISSA_BITS + EXPONENT_BITS);
const FLOAT_PRECISION = 24;
const DOUBLE_PRECISION = 53;
const FLOAT_MIN_QUANTUM = -149;

/** A finite double as mantissa * 2**exponent, the mantissa signed. */
export interface Parts {
  readonly mantissa: bigint;
  readonly exponent: number;
}

export function decompose(x: number): Parts {
  const raw = doubleWide(x),
    field = Number((raw >> MANTISSA_BITS) & EXPONENT_MASK),
    fraction = raw & MANTISSA_MASK,
    magnitude = field ? fraction | IMPLICIT_BIT : fraction;
  return {
    mantissa: raw & SIGN_BIT ? -magnitude : magnitude,
    exponent: (field || 1) - EXPONENT_BIAS,
  };
}

const bitLength = (n: bigint): number => n.toString(RADIX).length;

/** Rounds mantissa * 2**exponent to `precision` bits, ties to even, with a floor on the quantum. */
function roundParts(total: bigint, exponent: number, precision: number, floor: number): number {
  if (!total) return 0;
  const negative = total < ZERO,
    magnitude = negative ? -total : total;
  const quantum = Math.max(exponent + bitLength(magnitude) - precision, floor),
    shift = quantum - exponent;
  let kept = magnitude << BigInt(Math.max(-shift, 0));
  if (shift > 0) {
    const cut = BigInt(shift),
      half = ONE << (cut - ONE);
    kept = magnitude >> cut;
    const rest = magnitude - (kept << cut);
    if (rest > half || (rest === half && kept & ODD)) kept++;
  }
  const value = Number(kept) * RADIX ** quantum;
  return negative ? -value : value;
}

function fusedMultiplyAdd(x: number, y: number, z: number, precision: number, floor: number) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !x || !y || !z)
    return x * y + z;
  const a = decompose(x),
    b = decompose(y),
    c = decompose(z),
    product = a.mantissa * b.mantissa,
    exponent = a.exponent + b.exponent,
    low = Math.min(exponent, c.exponent);
  return roundParts(
    (product << BigInt(exponent - low)) + (c.mantissa << BigInt(c.exponent - low)),
    low,
    precision,
    floor,
  );
}

/** x*y+z with one rounding. */
export const fma = (x: number, y: number, z: number): number =>
  fusedMultiplyAdd(x, y, z, DOUBLE_PRECISION, MIN_QUANTUM_EXPONENT);
export const fmaf = (x: number, y: number, z: number): number =>
  Math.fround(fusedMultiplyAdd(x, y, z, FLOAT_PRECISION, FLOAT_MIN_QUANTUM));

/** IEEE remainder of x by y, with the sign and low three bits of the rounded quotient. */
export function remquo(x: number, y: number): { value: number; quotient: number } {
  if (Number.isNaN(x) || Number.isNaN(y) || !Number.isFinite(x) || !y)
    return { value: NaN, quotient: 0 };
  if (!Number.isFinite(y) || !x) return { value: x, quotient: 0 };
  const a = decompose(x),
    b = decompose(y),
    low = Math.min(a.exponent, b.exponent),
    numerator = (a.mantissa < ZERO ? -a.mantissa : a.mantissa) << BigInt(a.exponent - low),
    divisor = (b.mantissa < ZERO ? -b.mantissa : b.mantissa) << BigInt(b.exponent - low);
  let quotient = numerator / divisor,
    rest = numerator % divisor;
  const twice = rest * TWO;
  if (twice > divisor || (twice === divisor && quotient & ODD)) {
    quotient++;
    rest -= divisor;
  }
  const negative = x < 0 || Object.is(x, -0);
  let value = Number(rest) * RADIX ** low;
  if (negative) value = -value;
  const sign = negative === (y < 0 || Object.is(y, -0)) ? 1 : -1;
  return { value: value || (negative ? -0 : 0), quotient: sign * Number(quotient & LOW_BITS) };
}

export function ilogb(x: number): number {
  if (!x || Number.isNaN(x)) return INT_MIN;
  if (!Number.isFinite(x)) return INT_MAX;
  const { mantissa, exponent } = decompose(x);
  return exponent + bitLength(mantissa < ZERO ? -mantissa : mantissa) - 1;
}

export function logb(x: number): number {
  if (!x) return -Infinity;
  if (Number.isNaN(x) || !Number.isFinite(x)) return Math.abs(x);
  return ilogb(x);
}

/** The next double after x toward y. */
export function nextafter(x: number, y: number): number {
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  if (x === y) return y;
  if (!x) return y > 0 ? Number.MIN_VALUE : -Number.MIN_VALUE;
  const raw = doubleWide(x),
    away = x > 0 === y > x;
  const next = away ? raw + ONE : raw - ONE;
  const view = new DataView(new ArrayBuffer(Float64Array.BYTES_PER_ELEMENT));
  view.setBigUint64(0, next, true);
  return view.getFloat64(0, true);
}

/** The next float after x toward y, for values already rounded to float. */
export function nextafterf(x: number, y: number): number {
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  if (x === y) return y;
  const view = new DataView(new ArrayBuffer(Float32Array.BYTES_PER_ELEMENT));
  if (!x) {
    view.setUint32(0, 1, true);
    return y > 0 ? view.getFloat32(0, true) : -view.getFloat32(0, true);
  }
  view.setFloat32(0, x, true);
  const raw = view.getUint32(0, true);
  view.setUint32(0, x > 0 === y > x ? raw + 1 : raw - 1, true);
  return view.getFloat32(0, true);
}

/** Multiplies by 2**exponent without an intermediate overflow or underflow. */
export function ldexp(value: number, exponent: number): number {
  let x = value,
    n = exponent;
  if (!Number.isFinite(x) || x === 0) return x;
  n = Math.max(-EXPONENT_CLAMP, Math.min(EXPONENT_CLAMP, n));
  for (let step = 0; step < SCALE_STEPS && n > MAX_EXPONENT; step++) {
    x *= RADIX ** MAX_EXPONENT;
    n -= MAX_EXPONENT;
  }
  for (let step = 0; step < SCALE_STEPS && n < MIN_EXPONENT; step++) {
    x *= RADIX ** SCALE_DOWN;
    n -= SCALE_DOWN;
  }
  return x * RADIX ** n;
}
