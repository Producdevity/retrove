import { languageTag } from "./calendar/symbols";

const FIRST_LETTER = 0x41;
const LETTERS = 26;
const SEPARATOR_SAMPLE = 1234567.5;
const UNKNOWN_PREFIX = "Unknown";
/** NSLocaleLanguageDirection. */
export const LanguageDirection = {
  Unknown: 0,
  LeftToRight: 1,
  RightToLeft: 2,
  TopToBottom: 3,
  BottomToTop: 4,
} as const;
const RIGHT_TO_LEFT = new Set(["ar", "he", "iw", "fa", "ur", "ps", "sd", "ug", "yi", "dv", "ckb"]);
const NON_METRIC = new Set(["US", "LR", "MM"]);
/** Default currencies for the regions apps meet most; other regions have none rather than a guess. */
const CURRENCIES: Readonly<Record<string, string>> = {
  US: "USD",
  GB: "GBP",
  CA: "CAD",
  AU: "AUD",
  NZ: "NZD",
  JP: "JPY",
  CN: "CNY",
  KR: "KRW",
  IN: "INR",
  BR: "BRL",
  MX: "MXN",
  RU: "RUB",
  TR: "TRY",
  CH: "CHF",
  SE: "SEK",
  NO: "NOK",
  DK: "DKK",
  PL: "PLN",
  ZA: "ZAR",
  SG: "SGD",
  HK: "HKD",
  TW: "TWD",
  SA: "SAR",
  AE: "AED",
  IL: "ILS",
  ID: "IDR",
  TH: "THB",
  CZ: "CZK",
  HU: "HUF",
  AR: "ARS",
  CL: "CLP",
  CO: "COP",
  UA: "UAH",
  EG: "EGP",
  PH: "PHP",
  MY: "MYR",
  VN: "VND",
};
const EURO_REGIONS = [
  "AT",
  "BE",
  "CY",
  "DE",
  "EE",
  "ES",
  "FI",
  "FR",
  "GR",
  "HR",
  "IE",
  "IT",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PT",
  "SI",
  "SK",
];

export function currencyCode(country: string | undefined): string | undefined {
  if (!country) return undefined;
  return CURRENCIES[country] ?? (EURO_REGIONS.includes(country) ? "EUR" : undefined);
}
export function currencySymbol(
  identifier: string,
  country: string | undefined,
): string | undefined {
  const currency = currencyCode(country);
  if (!currency) return undefined;
  const parts = new Intl.NumberFormat(languageTag(identifier), {
    style: "currency",
    currency,
  }).formatToParts(1);
  return parts.find((part) => part.type === "currency")?.value;
}
export function numberSeparator(identifier: string, type: "decimal" | "group"): string | undefined {
  return new Intl.NumberFormat(languageTag(identifier))
    .formatToParts(SEPARATOR_SAMPLE)
    .find((part) => part.type === type)?.value;
}
export function measurementSystem(country: string | undefined): string {
  if (country === "US") return "U.S.";
  return country === "GB" ? "U.K." : "Metric";
}
export const usesMetricSystem = (country: string | undefined): boolean =>
  !country || !NON_METRIC.has(country);

function twoLetterCodes(type: "region" | "language"): string[] {
  const names = new Intl.DisplayNames(["en"], { type, fallback: "none" });
  const letters = Array.from({ length: LETTERS }, (_, index) =>
    String.fromCharCode(FIRST_LETTER + index),
  );
  return letters
    .flatMap((first) => letters.map((second) => first + second))
    .map((code) => (type === "region" ? code : code.toLowerCase()))
    .filter((code) => {
      const name = names.of(code);
      return name !== undefined && !name.startsWith(UNKNOWN_PREFIX);
    });
}
export const isoCountryCodes = (): string[] => twoLetterCodes("region");
export const isoLanguageCodes = (): string[] => twoLetterCodes("language");
export const isoCurrencyCodes = (): string[] => Intl.supportedValuesOf("currency");
/** Currencies some region uses, the way ICU's common currency list is. */
export function commonCurrencyCodes(): string[] {
  const used = new Set<string>();
  for (const country of isoCountryCodes()) {
    const code = currencyCode(country);
    if (code) used.add(code);
  }
  return [...used].sort();
}
/** Language and language_REGION identifiers the runtime has locale data for. */
export function availableLocaleIdentifiers(): string[] {
  const identifiers = new Set<string>();
  for (const language of isoLanguageCodes()) {
    if (Intl.DateTimeFormat.supportedLocalesOf([language]).length === 0) continue;
    identifiers.add(language);
    const region = new Intl.Locale(language).maximize().region;
    if (region) identifiers.add(`${language}_${region}`);
  }
  return [...identifiers].sort();
}

export function canonicalLocaleIdentifier(identifier: string): string {
  return canonicalTag(identifier).replaceAll("-", "_");
}
export function canonicalTag(identifier: string): string {
  const tag = identifier.replaceAll("_", "-");
  try {
    return Intl.getCanonicalLocales(tag)[0] ?? tag;
  } catch {
    return tag;
  }
}

function languageOf(language: string): string | undefined {
  const [code] = language.split(/[_-]/u);
  return code && /^[A-Za-z]{2,3}$/u.test(code) ? code.toLowerCase() : undefined;
}
export function characterDirection(language: string): number {
  const code = languageOf(language);
  if (!code) return LanguageDirection.Unknown;
  return RIGHT_TO_LEFT.has(code) ? LanguageDirection.RightToLeft : LanguageDirection.LeftToRight;
}
export function lineDirection(language: string): number {
  return languageOf(language) ? LanguageDirection.TopToBottom : LanguageDirection.Unknown;
}

export function displayName(
  tag: string,
  type: "language" | "region" | "script" | "currency",
  value: string,
): string | undefined {
  try {
    return new Intl.DisplayNames([tag], { type, fallback: "none" }).of(
      type === "language" ? value.replaceAll("_", "-") : value,
    );
  } catch {
    return undefined;
  }
}
