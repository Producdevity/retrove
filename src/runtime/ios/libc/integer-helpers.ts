import { doubleWide, f32, f64, floatWord, i64, u64 } from "./float-words";
import { halfBits, halfValue } from "./half-float";
import type { MathImport } from "./libm";

const WIDE_BITS = 64;
const WORD_BITS = 32;
const RADIX = 2;
/** The argument word after a 64-bit first argument. */
const AFTER_WIDE = 2;
const HEX = 16;
const HEX_BITS = 4;
const HALF_MASK = 0xffff;
/** How compiler-rt reports a comparison. */
const Order = { Less: 0, Equal: 1, Greater: 2 } as const;

/** ARM shifts by the low byte of a register, and 32 or more leaves nothing but the sign. */
const SHIFT_MASK = 0xff;
const shift = (a: (n: number) => number): bigint => BigInt(a(AFTER_WIDE) & SHIFT_MASK);
const wide = (value: bigint): bigint => BigInt.asUintN(WIDE_BITS, value);
const digits = (value: bigint, bits: number): string => value.toString(RADIX).padStart(bits, "0");
const leadingZeros = (value: bigint, bits: number): number =>
  value ? digits(value, bits).indexOf("1") : bits;
const trailingZeros = (value: bigint, bits: number): number =>
  value ? bits - 1 - digits(value, bits).lastIndexOf("1") : bits;
const population = (value: bigint, bits: number): number =>
  digits(value, bits).replaceAll("0", "").length;
const compare = (left: bigint, right: bigint): number =>
  left < right ? Order.Less : left > right ? Order.Greater : Order.Equal;

function swapBytes(value: bigint, bits: number): bigint {
  const pairs =
    value
      .toString(HEX)
      .padStart(bits / HEX_BITS, "0")
      .match(/../gu) ?? [];
  return BigInt(`0x${pairs.reverse().join("")}`);
}
/** Repeated squaring, rounding each step as compiler-rt does. */
function integerPower(base: number, exponent: number, round: (x: number) => number): number {
  let result = 1,
    factor = base,
    left = exponent;
  while (left) {
    if (left % RADIX) result = round(result * factor);
    left = Math.trunc(left / RADIX);
    if (left) factor = round(factor * factor);
  }
  return exponent < 0 ? round(1 / result) : result;
}

/** compiler-rt's integer, integer power and half-precision helpers, which libSystem exports. */
export function integerHelperImports(): Record<string, MathImport> {
  const funcs: Record<string, MathImport> = {
    ___ashldi3: (a) => wide(u64(a, 0) << shift(a)),
    ___lshrdi3: (a) => u64(a, 0) >> shift(a),
    ___ashrdi3: (a) => wide(i64(a, 0) >> shift(a)),
    ___muldi3: (a) => wide(u64(a, 0) * u64(a, AFTER_WIDE)),
    ___negdi2: (a) => wide(-u64(a, 0)),
    ___cmpdi2: (a) => compare(i64(a, 0), i64(a, AFTER_WIDE)),
    ___ucmpdi2: (a) => compare(u64(a, 0), u64(a, AFTER_WIDE)),
    ___ffsdi2: (a) => (u64(a, 0) ? trailingZeros(u64(a, 0), WIDE_BITS) + 1 : 0),
    ___bswapsi2: (a) => Number(swapBytes(BigInt(a(0) >>> 0), WORD_BITS)),
    ___bswapdi2: (a) => swapBytes(u64(a, 0), WIDE_BITS),
    ___powidf2: (a) => doubleWide(integerPower(f64(a, 0), a(AFTER_WIDE) | 0, Number)),
    ___powisf2: (a) => floatWord(integerPower(f32(a, 0), a(1) | 0, Math.fround)),
    ___truncdfhf2: (a) => halfBits(f64(a, 0)),
  };
  for (const [suffix, bits, read] of [
    ["si2", WORD_BITS, (a: (n: number) => number) => BigInt(a(0) >>> 0)],
    ["di2", WIDE_BITS, (a: (n: number) => number) => u64(a, 0)],
  ] as const) {
    funcs[`___clz${suffix}`] = (a) => leadingZeros(read(a), bits);
    funcs[`___ctz${suffix}`] = (a) => trailingZeros(read(a), bits);
    funcs[`___popcount${suffix}`] = (a) => population(read(a), bits);
    funcs[`___parity${suffix}`] = (a) => population(read(a), bits) % RADIX;
  }
  for (const name of ["___gnu_h2f_ieee", "___extendhfsf2"])
    funcs[name] = (a) => floatWord(halfValue(a(0) & HALF_MASK));
  for (const name of ["___gnu_f2h_ieee", "___truncsfhf2"]) funcs[name] = (a) => halfBits(f32(a, 0));
  return funcs;
}
