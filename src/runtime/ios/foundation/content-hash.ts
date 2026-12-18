/**
 * The hashes CoreFoundation gives strings, numbers and dates, so that objects that are
 * isEqual: also hash alike, as NSSet, NSMapTable and app code assume.
 */
const HASH_EVERYTHING_LIMIT = 96;
const CHUNK = 4;
const SAMPLE = 32;
const HALF_SAMPLE = 16;
const SHIFT_MASK = 31;
/** The HashNextFourUniChars multipliers in CFString.c. */
const RUNNING_FACTOR = 67_503_105;
const FIRST_FACTOR = 16_974_593;
const SECOND_FACTOR = 66_049;
const THIRD_FACTOR = 257;
const ONE_FACTOR = THIRD_FACTOR;
const Unit = { Second: 1, Third: 2, Fourth: 3 } as const;
const HASH_BITS = 32;
/** HASHFACTOR in CFInternal.h, the golden-ratio multiplier. */
const HASH_FACTOR = 2_654_435_761;
const ULONG_MAX = 0xffff_ffff;
const HALF = 0.5;

/** CFStringHash over UTF-16 code units: everything up to 96 units, else three 32-unit samples. */
export function stringHash(text: string): number {
  const length = text.length;
  const unit = (index: number) => text.charCodeAt(index);
  let result = length;
  const four = (start: number) => {
    result =
      (Math.imul(result, RUNNING_FACTOR) +
        Math.imul(unit(start), FIRST_FACTOR) +
        Math.imul(unit(start + Unit.Second), SECOND_FACTOR) +
        Math.imul(unit(start + Unit.Third), THIRD_FACTOR) +
        unit(start + Unit.Fourth)) |
      0;
  };
  const span = (start: number, end: number) => {
    for (let index = start; index < end; index += CHUNK) four(index);
  };
  if (length <= HASH_EVERYTHING_LIMIT) {
    const whole = length - (length % CHUNK);
    span(0, whole);
    for (let index = whole; index < length; index++)
      result = (Math.imul(result, ONE_FACTOR) + unit(index)) | 0;
  } else {
    span(0, SAMPLE);
    const middle = (length >> 1) - HALF_SAMPLE;
    span(middle, middle + SAMPLE);
    span(length - SAMPLE, length);
  }
  return (result + (result << (length & SHIFT_MASK))) >>> 0;
}
/** _CFHashInt: the magnitude times HASHFACTOR. */
export function integerHash(value: number | bigint): number {
  const magnitude = BigInt.asUintN(
    HASH_BITS,
    typeof value === "bigint"
      ? value < BigInt(0)
        ? -value
        : value
      : BigInt(Math.abs(Math.trunc(value))),
  );
  return Math.imul(Number(magnitude), HASH_FACTOR) >>> 0;
}
/** _CFHashDouble: integral and fractional parts, so 1 and 1.0 hash alike. */
export function doubleHash(value: number): number {
  if (!Number.isFinite(value)) return integerHash(0);
  const magnitude = Math.abs(value),
    integral = Math.floor(magnitude + HALF);
  const integralHash = Math.imul(HASH_FACTOR, (integral % ULONG_MAX) >>> 0);
  return (integralHash + Math.trunc((magnitude - integral) * ULONG_MAX)) >>> 0;
}
export function numericHash(value: boolean | number | bigint): number {
  if (typeof value === "boolean") return integerHash(Number(value));
  if (typeof value === "bigint" || Number.isInteger(value)) return integerHash(value);
  return doubleHash(value);
}
