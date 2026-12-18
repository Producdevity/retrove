import { searchText, StringCompareOption } from "./search-text";

const DIGIT = /\d/u;
const NORMALIZING_OPTIONS =
  StringCompareOption.CaseInsensitive |
  StringCompareOption.Literal |
  StringCompareOption.DiacriticInsensitive;

function digitRun(value: string, from: number): string {
  let end = from;
  while (end < value.length && DIGIT.test(value.charAt(end))) end++;
  return value.slice(from, end);
}
function compareDigitRuns(left: string, right: string): number {
  const a = left.replace(/^0+/u, ""),
    b = right.replace(/^0+/u, "");
  if (a.length !== b.length) return Math.sign(a.length - b.length);
  return a === b ? 0 : a < b ? -1 : 1;
}
function compareUnits(left: string, right: string, numeric: boolean): number {
  let a = 0,
    b = 0;
  while (a < left.length && b < right.length) {
    const x = left.charAt(a),
      y = right.charAt(b);
    if (numeric && DIGIT.test(x) && DIGIT.test(y)) {
      const first = digitRun(left, a),
        second = digitRun(right, b),
        order = compareDigitRuns(first, second);
      if (order) return order;
      a += first.length;
      b += second.length;
      continue;
    }
    const delta = left.charCodeAt(a) - right.charCodeAt(b);
    if (delta) return Math.sign(delta);
    a++;
    b++;
  }
  return Math.sign(left.length - a - (right.length - b));
}
/** NSString's non-localized comparison: -1, 0 or 1 under the NSStringCompareOptions flags. */
export function compareText(left: string, right: string, options: number): number {
  const mask = options & NORMALIZING_OPTIONS;
  return compareUnits(
    searchText(left, mask).value,
    searchText(right, mask).value,
    Boolean(options & StringCompareOption.Numeric),
  );
}
/** The comparison localizedStandardCompare: applies: numeric, case and diacritic blind, with a tiebreak. */
export function compareStandard(left: string, right: string, locale: string | undefined): number {
  const loose = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const order = loose.compare(left, right);
  return order
    ? Math.sign(order)
    : Math.sign(new Intl.Collator(locale, { numeric: true }).compare(left, right));
}
export function compareLocalized(
  left: string,
  right: string,
  options: number,
  locale: string | undefined,
): number {
  const insensitive = Boolean(options & StringCompareOption.CaseInsensitive);
  const blind = Boolean(options & StringCompareOption.DiacriticInsensitive);
  const sensitivity = insensitive ? (blind ? "base" : "accent") : blind ? "case" : "variant";
  return Math.sign(
    new Intl.Collator(locale, {
      numeric: Boolean(options & StringCompareOption.Numeric),
      sensitivity,
    }).compare(left, right),
  );
}
/** Length of the longest shared prefix, in UTF-16 units of `left`. */
export function commonPrefixLength(left: string, right: string, options: number): number {
  const mask = options & NORMALIZING_OPTIONS;
  const first = searchText(left, mask),
    second = searchText(right, mask);
  let shared = 0;
  while (
    shared < first.value.length &&
    shared < second.value.length &&
    first.value.charAt(shared) === second.value.charAt(shared)
  )
    shared++;
  let end = shared;
  while (end > 0 && !first.boundaries.has(end)) end--;
  return first.boundaries.get(end) ?? 0;
}
/** NSString's capitalizedString: the first cased letter of each word upper, the rest lower. */
export function capitalized(value: string, locale?: string): string {
  const parts: string[] = [];
  let started = false;
  for (const character of value) {
    const delimiter = !/[\p{L}\p{N}\p{M}'’]/u.test(character);
    if (delimiter) started = false;
    const upper = character.toLocaleUpperCase(locale);
    const cased = upper !== character.toLocaleLowerCase(locale);
    if (!delimiter && !started && cased) {
      parts.push(upper);
      started = true;
    } else parts.push(delimiter ? character : character.toLocaleLowerCase(locale));
  }
  return parts.join("");
}
