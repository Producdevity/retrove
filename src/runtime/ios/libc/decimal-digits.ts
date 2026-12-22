const RADIX = 10n;
const ZERO = 0n;
const ONE = 1n;
const TWO = 2n;
const MANTISSA_BITS = 52n;
const MANTISSA_MASK = 0xf_ffff_ffff_ffffn;
const EXPONENT_MASK = 0x7ffn;
/** The power of two a stored exponent of zero scales the integer mantissa by, plus one. */
const EXPONENT_OFFSET = 1075;

export interface DecimalDigits {
  /** Significant digits without trailing zeros. */
  readonly digits: string;
  /** Where the decimal point falls, counted from the first digit. */
  readonly point: number;
}

/** The integer nearest to |value| * 10^places, computed exactly with ties to even. */
function scaled(value: number, places: number): bigint {
  const view = new DataView(new ArrayBuffer(Float64Array.BYTES_PER_ELEMENT));
  view.setFloat64(0, Math.abs(value));
  const bits = view.getBigUint64(0),
    stored = (bits >> MANTISSA_BITS) & EXPONENT_MASK,
    mantissa = (bits & MANTISSA_MASK) | (stored ? ONE << MANTISSA_BITS : ZERO),
    exponent = Math.max(1, Number(stored)) - EXPONENT_OFFSET;
  let numerator = mantissa,
    denominator = ONE;
  if (exponent >= 0) numerator <<= BigInt(exponent);
  else denominator <<= BigInt(-exponent);
  if (places >= 0) numerator *= RADIX ** BigInt(places);
  else denominator *= RADIX ** BigInt(-places);
  const quotient = numerator / denominator,
    twice = (numerator % denominator) * TWO;
  const up = twice > denominator || (twice === denominator && (quotient & ONE) === ONE);
  return up ? quotient + ONE : quotient;
}
const trimmed = (digits: string): string => digits.replace(/0+$/, "");

/** A finite, nonzero value rounded to `places` decimal places. */
export function fixedDigits(value: number, places: number): DecimalDigits {
  const rounded = scaled(value, places);
  if (!rounded) return { digits: "", point: -places };
  const text = rounded.toString();
  return { digits: trimmed(text), point: text.length - places };
}

/** A finite, nonzero value rounded to `count` significant digits, at least one. */
export function significantDigits(value: number, count: number): DecimalDigits {
  const wanted = Math.max(1, count);
  let exponent = Math.floor(Math.log10(Math.abs(value)));
  for (;;) {
    const text = scaled(value, wanted - 1 - exponent).toString();
    if (text.length === wanted) return { digits: trimmed(text), point: exponent + 1 };
    exponent += text.length > wanted ? 1 : -1;
  }
}
