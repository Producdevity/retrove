import { currencyCode, currencySymbol, measurementSystem, numberSeparator } from "./locale-data";
/** NSLocale component keys share their values with the CFLocale keys they bridge to. */
export const LocaleKey = {
  Identifier: "kCFLocaleIdentifierKey",
  LanguageCode: "kCFLocaleLanguageCodeKey",
  CountryCode: "kCFLocaleCountryCodeKey",
  ScriptCode: "kCFLocaleScriptCodeKey",
  CurrencyCode: "kCFLocaleCurrencyCodeKey",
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
  _NSLocaleCurrencyCode: LocaleKey.CurrencyCode,
  _NSLocaleCurrencySymbol: LocaleKey.CurrencySymbol,
  _NSLocaleDecimalSeparator: LocaleKey.DecimalSeparator,
  _NSLocaleGroupingSeparator: LocaleKey.GroupingSeparator,
  _NSLocaleMeasurementSystem: LocaleKey.MeasurementSystem,
  _NSLocaleUsesMetricSystem: LocaleKey.UsesMetricSystem,
};

/** A component of an ICU locale identifier such as "en_US" or "zh_Hant_TW". */
export function localeComponent(identifier: string, key: string): string | undefined {
  const parts = identifier.split(/[_-]/u).filter(Boolean);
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
      return currencyCode(country);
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
