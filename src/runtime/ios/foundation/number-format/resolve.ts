import { currencyCode } from "../locale-data";
import { languageTag } from "../calendar/symbols";
import { Style, type NumberState, type TextKey } from "./state";

const DEFAULT_CURRENCY = "USD";
const GROUPING_SAMPLE = 123_456_789;
const SEPARATOR_SAMPLE = 1_234_567.5;
const SAMPLE = 1;
const PER_MILL = "‰";
const DECIMAL_DIGITS = 3;
const SCIENTIFIC_SIGNIFICANT = 15;
const DEFAULT_PRIMARY_GROUP = 3;
const SECOND_LAST = 2;
const MINIMUM_GROUPS_FOR_SECONDARY = 2;
const TYPES_IN_NUMBER = new Set([
  "integer",
  "group",
  "decimal",
  "fraction",
  "exponentSeparator",
  "exponentMinusSign",
  "exponentInteger",
]);

export interface Resolved {
  tag: string;
  currency: string;
  text: Record<TextKey, string>;
  minimumInteger: number;
  maximumInteger: number | undefined;
  minimumFraction: number;
  maximumFraction: number;
  minimumSignificant: number;
  maximumSignificant: number;
  significant: boolean;
  grouping: boolean;
  primary: number;
  secondary: number;
}

const partValue = (parts: Intl.NumberFormatPart[], type: string, fallback: string): string =>
  parts.find((part) => part.type === type)?.value ?? fallback;

export function localeCurrency(tag: string): string {
  try {
    return currencyCode(new Intl.Locale(tag).maximize().region) ?? DEFAULT_CURRENCY;
  } catch {
    return DEFAULT_CURRENCY;
  }
}

function groupSizes(tag: string): { primary: number; secondary: number } {
  const groups = new Intl.NumberFormat(tag, { useGrouping: "always" })
    .formatToParts(GROUPING_SAMPLE)
    .filter((part) => part.type === "integer")
    .map((part) => part.value.length);
  const primary = groups.at(-1) ?? DEFAULT_PRIMARY_GROUP;
  const secondary =
    groups.length > MINIMUM_GROUPS_FOR_SECONDARY ? (groups.at(-SECOND_LAST) ?? primary) : primary;
  return { primary, secondary };
}

/** Splits a formatted sample into the text around its digits. */
export function affixesOf(parts: Intl.NumberFormatPart[]): { prefix: string; suffix: string } {
  const first = parts.findIndex((part) => TYPES_IN_NUMBER.has(part.type));
  const last = parts.findLastIndex((part) => TYPES_IN_NUMBER.has(part.type));
  const join = (slice: Intl.NumberFormatPart[]): string => slice.map((part) => part.value).join("");
  return first < 0
    ? { prefix: "", suffix: "" }
    : { prefix: join(parts.slice(0, first)), suffix: join(parts.slice(last + 1)) };
}

function styleOptions(style: number, currency: string): Intl.NumberFormatOptions {
  if (style === Style.Currency) return { style: "currency", currency };
  if (style === Style.Percent) return { style: "percent" };
  if (style === Style.Scientific) return { notation: "scientific" };
  return {};
}

function defaultDigits(
  tag: string,
  style: number,
  currency: string,
): { minimum: number; maximum: number } {
  if (style === Style.Currency) {
    const options = new Intl.NumberFormat(tag, styleOptions(style, currency)).resolvedOptions();
    return {
      minimum: options.minimumFractionDigits ?? 0,
      maximum: options.maximumFractionDigits ?? 0,
    };
  }
  return { minimum: 0, maximum: style === Style.Decimal ? DECIMAL_DIGITS : 0 };
}

function defaultText(tag: string, style: number, currency: string): Record<TextKey, string> {
  const options = styleOptions(style, currency);
  const positive = new Intl.NumberFormat(tag, options).formatToParts(SAMPLE);
  const negative = new Intl.NumberFormat(tag, options).formatToParts(-SAMPLE);
  const plain = new Intl.NumberFormat(tag, { useGrouping: "always" }).formatToParts(
    SEPARATOR_SAMPLE,
  );
  const money = new Intl.NumberFormat(tag, styleOptions(Style.Currency, currency));
  const moneyParts = money.formatToParts(SEPARATOR_SAMPLE);
  const signed = new Intl.NumberFormat(tag, { signDisplay: "always" }).formatToParts(SAMPLE);
  const symbol = partValue(moneyParts, "currency", currency);
  const positiveAffixes = affixesOf(positive),
    negativeAffixes = affixesOf(negative);
  return {
    decimalSeparator: partValue(plain, "decimal", "."),
    groupingSeparator: partValue(plain, "group", ","),
    currencyDecimalSeparator: partValue(moneyParts, "decimal", "."),
    currencyGroupingSeparator: partValue(moneyParts, "group", ","),
    currencySymbol: symbol,
    internationalCurrencySymbol: currency,
    currencyCode: currency,
    percentSymbol: partValue(
      new Intl.NumberFormat(tag, { style: "percent" }).formatToParts(SAMPLE),
      "percentSign",
      "%",
    ),
    perMillSymbol: PER_MILL,
    minusSign: partValue(negative, "minusSign", "-"),
    plusSign: partValue(signed, "plusSign", "+"),
    exponentSymbol: partValue(
      new Intl.NumberFormat(tag, { notation: "scientific" }).formatToParts(SEPARATOR_SAMPLE),
      "exponentSeparator",
      "E",
    ),
    positiveInfinitySymbol: partValue(
      new Intl.NumberFormat(tag).formatToParts(Infinity),
      "infinity",
      "∞",
    ),
    negativeInfinitySymbol: `${partValue(negative, "minusSign", "-")}${partValue(
      new Intl.NumberFormat(tag).formatToParts(Infinity),
      "infinity",
      "∞",
    )}`,
    notANumberSymbol: partValue(new Intl.NumberFormat(tag).formatToParts(NaN), "nan", "NaN"),
    zeroSymbol: "",
    positivePrefix: positiveAffixes.prefix,
    positiveSuffix: positiveAffixes.suffix,
    negativePrefix: negativeAffixes.prefix,
    negativeSuffix: negativeAffixes.suffix,
    paddingCharacter: " ",
  };
}

const cache = new Map<string, Record<TextKey, string>>();

/** The settings a formatter uses: its own choices over what the locale and style give. */
export function resolve(state: NumberState, identifier: string): Resolved {
  const tag = languageTag(identifier);
  const currency = state.text.get("currencyCode") ?? localeCurrency(tag);
  const key = `${tag}|${state.style}|${currency}`;
  let defaults = cache.get(key);
  if (!defaults) {
    defaults = defaultText(tag, state.style, currency);
    cache.set(key, defaults);
  }
  const text = { ...defaults };
  for (const [name, value] of state.text) text[name] = value;
  const digits = defaultDigits(tag, state.style, currency);
  const sizes = groupSizes(tag);
  const maximumFraction = Math.max(
    state.maximumFraction ?? Math.max(digits.maximum, state.minimumFraction ?? 0),
    state.minimumFraction ?? 0,
  );
  return {
    tag,
    currency,
    text,
    minimumInteger: state.minimumInteger ?? (state.style === Style.None ? 0 : 1),
    maximumInteger: state.maximumInteger,
    minimumFraction: state.minimumFraction ?? Math.min(digits.minimum, maximumFraction),
    maximumFraction,
    minimumSignificant: state.minimumSignificant ?? 1,
    maximumSignificant: state.maximumSignificant ?? SCIENTIFIC_SIGNIFICANT,
    significant: state.significant,
    grouping: state.grouping ?? (state.style !== Style.None && state.style !== Style.Scientific),
    primary: state.groupingSize ?? sizes.primary,
    secondary: state.secondaryGroupingSize ?? state.groupingSize ?? sizes.secondary,
  };
}
