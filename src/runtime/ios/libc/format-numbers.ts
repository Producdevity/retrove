import { doubleBits } from "../abi/scalars";
import { fixedDigits, significantDigits } from "./decimal-digits";

const ZERO = 0n;
const ONE = 1n;
const HEX_RADIX = 16;
const OCTAL_RADIX = 8;
const DECIMAL_RADIX = 10;
const BINARY_RADIX = 2;
const LONG_BITS = 64;
/** Bits of a word that a shorter argument leaves unused. */
const UnusedBits = { Byte: 24, Half: 16 } as const;
/** From here on, toFixed gives an exponent. */
const FIXED_LIMIT = 1e21;
const FIXED_PLACES = 100;
const DEFAULT_PRECISION = 6;
const EXPONENT_DIGITS = 2;
const SHORTEST_EXPONENT = -4;
const MANTISSA_BITS = 52n;
const MANTISSA_MASK = 0xf_ffff_ffff_ffffn;
const EXPONENT_BIAS = 1023;
const SUBNORMAL_EXPONENT = -1022;
const HEX_MANTISSA_DIGITS = 13;
const BITS_PER_HEX_DIGIT = 4;

export interface Piece {
  s: string;
  prefix: string;
  pad: string;
}

/** The argument as the type that `length` names; 64-bit ones are bigints. */
function narrowed(
  value: number | bigint,
  signed: boolean,
  length: string | undefined,
): number | bigint {
  if (typeof value === "bigint")
    return signed ? BigInt.asIntN(LONG_BITS, value) : BigInt.asUintN(LONG_BITS, value);
  const unused = length === "hh" ? UnusedBits.Byte : length === "h" ? UnusedBits.Half : 0;
  return signed ? (value << unused) >> unused : (value << unused) >>> unused;
}

export function formatInteger(
  value: number | bigint,
  kind: string,
  flags: string,
  precision: number | undefined,
  length: string | undefined,
): Piece {
  const signed = kind === "d" || kind === "i";
  const radix = "xXp".includes(kind) ? HEX_RADIX : kind === "o" ? OCTAL_RADIX : DECIMAL_RADIX;
  let n = narrowed(value, signed, length);
  let prefix = "";
  if (n < 0) {
    n = -n;
    prefix = "-";
  } else if (signed) prefix = flags.includes("+") ? "+" : flags.includes(" ") ? " " : "";
  let s = !n && precision === 0 ? "" : n.toString(radix);
  let pad = " ";
  if (precision !== undefined) s = s.padStart(precision, "0");
  else if (flags.includes("0")) pad = "0";
  if (kind === "p" || (flags.includes("#") && n && radix === HEX_RADIX)) prefix = "0x";
  if (flags.includes("#") && radix === OCTAL_RADIX && !s.startsWith("0")) prefix = "0";
  if (kind === "X") {
    s = s.toUpperCase();
    prefix = prefix.toUpperCase();
  }
  return { s, prefix, pad };
}

function hexFloat(n: number, precision: number | undefined, alternate: boolean) {
  const magnitude = doubleBits(n);
  const biased = Number(magnitude >> MANTISSA_BITS),
    exponent = biased ? biased - EXPONENT_BIAS : magnitude ? SUBNORMAL_EXPONENT : 0;
  const digits = precision ?? DEFAULT_PRECISION;
  let fraction = (magnitude & MANTISSA_MASK).toString(HEX_RADIX).padStart(HEX_MANTISSA_DIGITS, "0");
  let lead = biased ? 1 : 0;
  if (precision !== undefined && digits < HEX_MANTISSA_DIGITS) {
    const significand = (BigInt(lead) << MANTISSA_BITS) | (magnitude & MANTISSA_MASK);
    const shift = BigInt((HEX_MANTISSA_DIGITS - digits) * BITS_PER_HEX_DIGIT),
      half = ONE << (shift - ONE);
    const keep = significand >> shift,
      remainder = significand - (keep << shift);
    const rounded = keep + (remainder > half || (remainder === half && keep & ONE) ? ONE : ZERO);
    const text = rounded.toString(HEX_RADIX).padStart(digits + 1, "0");
    lead = parseInt(text.charAt(0), HEX_RADIX);
    fraction = text.slice(1);
  } else
    fraction = precision === undefined ? fraction.replace(/0+$/, "") : fraction.padEnd(digits, "0");
  return (
    lead +
    (fraction || alternate ? "." + fraction : "") +
    "p" +
    (exponent < 0 ? "" : "+") +
    exponent
  );
}

/** Whether n lies halfway between two values of `places` decimals: its last bit is one place on. */
function isTie(n: number, places: number): boolean {
  const scaled = n * BINARY_RADIX ** places;
  return !Number.isInteger(scaled) && Number.isInteger(scaled * BINARY_RADIX);
}
/** Digits as Darwin prints them: exact however large the value, with ties rounded to even. */
function fixedText(n: number, places: number): string {
  // toFixed is exact too, except that it rounds ties up.
  if (n < FIXED_LIMIT && places <= FIXED_PLACES && !isTie(n, places)) return n.toFixed(places);
  const { digits, point } = n ? fixedDigits(n, places) : { digits: "", point: -places };
  const whole = Math.max(1, point);
  const text = digits.padStart(digits.length + whole - point, "0").padEnd(whole + places, "0");
  return text.slice(0, whole) + (places ? "." + text.slice(whole) : "");
}
const decimalExponent = (n: number, significant: number): number =>
  n ? significantDigits(n, significant).point - 1 : 0;
function exponentText(n: number, places: number): string {
  const { digits, point } = n ? significantDigits(n, places + 1) : { digits: "0", point: 1 };
  const text = digits.padEnd(places + 1, "0"),
    exponent = point - 1,
    power = String(Math.abs(exponent)).padStart(EXPONENT_DIGITS, "0");
  return `${text.slice(0, 1)}${places ? "." + text.slice(1) : ""}e${exponent < 0 ? "-" : "+"}${power}`;
}

function decimalFloat(n: number, code: string, flags: string, precision: number | undefined) {
  const digits = precision ?? DEFAULT_PRECISION;
  let style = code,
    places = digits;
  if (code === "g") {
    const significant = Math.max(1, digits);
    const exponent = decimalExponent(n, significant);
    style = exponent < SHORTEST_EXPONENT || exponent >= significant ? "e" : "f";
    places = style === "e" ? significant - 1 : Math.max(0, significant - exponent - 1);
  }
  const text = style === "f" ? fixedText(n, places) : exponentText(n, places);
  const [first = "", power] = text.split("e");
  let mantissa = first;
  if (code === "g" && !flags.includes("#") && mantissa.includes("."))
    mantissa = mantissa.replace(/0+$/, "").replace(/\.$/, "");
  if (flags.includes("#") && !mantissa.includes(".")) mantissa += ".";
  return mantissa + (power === undefined ? "" : "e" + power);
}

export function formatFloat(
  value: number,
  kind: string,
  flags: string,
  precision: number | undefined,
): Piece {
  let n = value;
  let prefix =
    n < 0 || Object.is(n, -0) ? "-" : flags.includes("+") ? "+" : flags.includes(" ") ? " " : "";
  n = Math.abs(n);
  const code = kind.toLowerCase();
  let s = "",
    pad = " ";
  if (Number.isNaN(n)) s = "nan";
  else if (n === Infinity) s = "inf";
  else {
    if (flags.includes("0")) pad = "0";
    if (code === "a") {
      s = hexFloat(n, precision, flags.includes("#"));
      prefix += "0x";
    } else s = decimalFloat(n, code, flags, precision);
  }
  if (kind === kind.toUpperCase()) {
    s = s.toUpperCase();
    prefix = prefix.toUpperCase();
  }
  return { s, prefix, pad };
}
