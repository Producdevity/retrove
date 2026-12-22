import { currencyCode, currencySymbol, measurementSystem, numberSeparator } from "./locale-data";
/** NSLocale component keys share their values with the CFLocale keys they bridge to. */
export const LocaleKey = {
  Identifier: "kCFLocaleIdentifierKey",
  LanguageCode: "kCFLocaleLanguageCodeKey",
  CountryCode: "kCFLocaleCountryCodeKey",
  ScriptCode: "kCFLocaleScriptCodeKey",
  VariantCode: "kCFLocaleVariantCodeKey",
  ExemplarCharacterSet: "kCFLocaleExemplarCharacterSetKey",
  Calendar: "kCFLocaleCalendarKey",
  CalendarIdentifier: "calendar",
  CollationIdentifier: "collation",
  CollatorIdentifier: "kCFLocaleCollatorIdentifierKey",
  QuotationBeginDelimiter: "kCFLocaleQuotationBeginDelimiterKey",
  QuotationEndDelimiter: "kCFLocaleQuotationEndDelimiterKey",
  AlternateQuotationBeginDelimiter: "kCFLocaleAlternateQuotationBeginDelimiterKey",
  AlternateQuotationEndDelimiter: "kCFLocaleAlternateQuotationEndDelimiterKey",
  CurrencyCode: "currency",
  CurrencySymbol: "kCFLocaleCurrencySymbolKey",
  DecimalSeparator: "kCFLocaleDecimalSeparatorKey",
  GroupingSeparator: "kCFLocaleGroupingSeparatorKey",
  MeasurementSystem: "kCFLocaleMeasurementSystemKey",
  UsesMetricSystem: "kCFLocaleUsesMetricSystemKey",
} as const;
export const LocaleSymbols: Readonly<Record<string, string>> = {
  _NSLocaleIdentifier: LocaleKey.Identifier,
  _NSLocaleLanguageCode: LocaleKey.LanguageCode,
  _NSLocaleCountryCode: LocaleKey.CountryCode,
  _NSLocaleScriptCode: LocaleKey.ScriptCode,
  _NSLocaleVariantCode: LocaleKey.VariantCode,
  _NSLocaleExemplarCharacterSet: LocaleKey.ExemplarCharacterSet,
  _NSLocaleCalendar: LocaleKey.Calendar,
  _NSLocaleCollationIdentifier: LocaleKey.CollationIdentifier,
  _NSLocaleCollatorIdentifier: LocaleKey.CollatorIdentifier,
  _NSLocaleQuotationBeginDelimiterKey: LocaleKey.QuotationBeginDelimiter,
  _NSLocaleQuotationEndDelimiterKey: LocaleKey.QuotationEndDelimiter,
  _NSLocaleAlternateQuotationBeginDelimiterKey: LocaleKey.AlternateQuotationBeginDelimiter,
  _NSLocaleAlternateQuotationEndDelimiterKey: LocaleKey.AlternateQuotationEndDelimiter,
  _NSLocaleCurrencyCode: LocaleKey.CurrencyCode,
  _NSLocaleCurrencySymbol: LocaleKey.CurrencySymbol,
  _NSLocaleDecimalSeparator: LocaleKey.DecimalSeparator,
  _NSLocaleGroupingSeparator: LocaleKey.GroupingSeparator,
  _NSLocaleMeasurementSystem: LocaleKey.MeasurementSystem,
  _NSLocaleUsesMetricSystem: LocaleKey.UsesMetricSystem,
};

const VARIANT = /^(?:[A-Za-z\d]{5,8}|\d[A-Za-z\d]{3})$/u;
const DEFAULT_CALENDAR = "gregorian";
/** The calendars NSCalendar has identifiers for; a locale naming another has none. */
const CALENDARS: readonly string[] = [
  DEFAULT_CALENDAR,
  "buddhist",
  "chinese",
  "coptic",
  "ethiopic",
  "ethiopic-amete-alem",
  "hebrew",
  "indian",
  "islamic",
  "islamic-civil",
  "iso8601",
  "japanese",
  "persian",
  "roc",
];
/** The keyword settings after the "@" of an ICU identifier, such as "calendar=buddhist". */
export function localeKeywords(identifier: string): ReadonlyMap<string, string> {
  const settings = identifier.split("@")[1]?.split(";") ?? [];
  return new Map(
    settings
      .map((setting) => setting.split("="))
      .flatMap(([name, value]) => (name && value ? [[name.toLowerCase(), value] as const] : [])),
  );
}

/** A component of an ICU locale identifier such as "en_US" or "zh_Hant_TW". */
export function localeComponent(identifier: string, key: string): string | undefined {
  const parts = (identifier.split("@")[0] ?? "").split(/[_-]/u).filter(Boolean);
  const [language] = parts;
  const script = parts.slice(1).find((part) => /^[A-Za-z]{4}$/u.test(part));
  const country = parts.slice(1).find((part) => /^(?:[A-Za-z]{2}|\d{3})$/u.test(part));
  switch (key) {
    case LocaleKey.Identifier:
      return identifier;
    case LocaleKey.LanguageCode:
      return language?.toLowerCase();
    case LocaleKey.CountryCode:
      return country?.toUpperCase();
    case LocaleKey.ScriptCode:
      return script;
    case LocaleKey.VariantCode:
      return parts
        .slice(1)
        .find((part) => VARIANT.test(part))
        ?.toUpperCase();
    case LocaleKey.CalendarIdentifier: {
      const calendar = localeKeywords(identifier).get(key) ?? DEFAULT_CALENDAR;
      return CALENDARS.includes(calendar) ? calendar : undefined;
    }
    case LocaleKey.CollationIdentifier:
      return localeKeywords(identifier).get(key);
    case LocaleKey.CollatorIdentifier:
      return identifier;
    default:
      return formattingComponent(identifier, key, country?.toUpperCase());
  }
}

/** The components that depend on the region and on number formatting rather than on the identifier text. */
function formattingComponent(
  identifier: string,
  key: string,
  country: string | undefined,
): string | undefined {
  switch (key) {
    case LocaleKey.CurrencyCode:
      return localeKeywords(identifier).get(key)?.toUpperCase() ?? currencyCode(country);
    case LocaleKey.CurrencySymbol:
      return currencySymbol(identifier, country);
    case LocaleKey.DecimalSeparator:
      return numberSeparator(identifier, "decimal");
    case LocaleKey.GroupingSeparator:
      return numberSeparator(identifier, "group");
    case LocaleKey.MeasurementSystem:
      return measurementSystem(country);
    default:
      return undefined;
  }
}
