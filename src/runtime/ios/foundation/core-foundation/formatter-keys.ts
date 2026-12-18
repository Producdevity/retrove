import { LocaleKey } from "../locale-components";

/** CFDateFormatter property keys; each key's value is its own name. */
export const DateFormatterKey = {
  IsLenient: "kCFDateFormatterIsLenient",
  TimeZone: "kCFDateFormatterTimeZone",
  CalendarName: "kCFDateFormatterCalendarName",
  DefaultFormat: "kCFDateFormatterDefaultFormat",
  TwoDigitStartDate: "kCFDateFormatterTwoDigitStartDate",
  DefaultDate: "kCFDateFormatterDefaultDate",
  Calendar: "kCFDateFormatterCalendar",
  EraSymbols: "kCFDateFormatterEraSymbols",
  MonthSymbols: "kCFDateFormatterMonthSymbols",
  ShortMonthSymbols: "kCFDateFormatterShortMonthSymbols",
  WeekdaySymbols: "kCFDateFormatterWeekdaySymbols",
  ShortWeekdaySymbols: "kCFDateFormatterShortWeekdaySymbols",
  AMSymbol: "kCFDateFormatterAMSymbol",
  PMSymbol: "kCFDateFormatterPMSymbol",
  LongEraSymbols: "kCFDateFormatterLongEraSymbols",
  VeryShortMonthSymbols: "kCFDateFormatterVeryShortMonthSymbols",
  StandaloneMonthSymbols: "kCFDateFormatterStandaloneMonthSymbols",
  ShortStandaloneMonthSymbols: "kCFDateFormatterShortStandaloneMonthSymbols",
  VeryShortStandaloneMonthSymbols: "kCFDateFormatterVeryShortStandaloneMonthSymbols",
  VeryShortWeekdaySymbols: "kCFDateFormatterVeryShortWeekdaySymbols",
  StandaloneWeekdaySymbols: "kCFDateFormatterStandaloneWeekdaySymbols",
  ShortStandaloneWeekdaySymbols: "kCFDateFormatterShortStandaloneWeekdaySymbols",
  VeryShortStandaloneWeekdaySymbols: "kCFDateFormatterVeryShortStandaloneWeekdaySymbols",
  QuarterSymbols: "kCFDateFormatterQuarterSymbols",
  ShortQuarterSymbols: "kCFDateFormatterShortQuarterSymbols",
  StandaloneQuarterSymbols: "kCFDateFormatterStandaloneQuarterSymbols",
  ShortStandaloneQuarterSymbols: "kCFDateFormatterShortStandaloneQuarterSymbols",
  GregorianStartDate: "kCFDateFormatterGregorianStartDate",
  DoesRelativeDateFormatting: "kCFDateFormatterDoesRelativeDateFormattingKey",
} as const;

/** CFNumberFormatter property keys; each key's value is its own name. */
export const NumberFormatterKey = {
  CurrencyCode: "kCFNumberFormatterCurrencyCode",
  DecimalSeparator: "kCFNumberFormatterDecimalSeparator",
  CurrencyDecimalSeparator: "kCFNumberFormatterCurrencyDecimalSeparator",
  AlwaysShowDecimalSeparator: "kCFNumberFormatterAlwaysShowDecimalSeparator",
  GroupingSeparator: "kCFNumberFormatterGroupingSeparator",
  CurrencyGroupingSeparator: "kCFNumberFormatterCurrencyGroupingSeparator",
  UseGroupingSeparator: "kCFNumberFormatterUseGroupingSeparator",
  PercentSymbol: "kCFNumberFormatterPercentSymbol",
  ZeroSymbol: "kCFNumberFormatterZeroSymbol",
  NaNSymbol: "kCFNumberFormatterNaNSymbol",
  InfinitySymbol: "kCFNumberFormatterInfinitySymbol",
  MinusSign: "kCFNumberFormatterMinusSign",
  PlusSign: "kCFNumberFormatterPlusSign",
  CurrencySymbol: "kCFNumberFormatterCurrencySymbol",
  ExponentSymbol: "kCFNumberFormatterExponentSymbol",
  MinIntegerDigits: "kCFNumberFormatterMinIntegerDigits",
  MaxIntegerDigits: "kCFNumberFormatterMaxIntegerDigits",
  MinFractionDigits: "kCFNumberFormatterMinFractionDigits",
  MaxFractionDigits: "kCFNumberFormatterMaxFractionDigits",
  GroupingSize: "kCFNumberFormatterGroupingSize",
  SecondaryGroupingSize: "kCFNumberFormatterSecondaryGroupingSize",
  RoundingMode: "kCFNumberFormatterRoundingMode",
  RoundingIncrement: "kCFNumberFormatterRoundingIncrement",
  FormatWidth: "kCFNumberFormatterFormatWidth",
  PaddingPosition: "kCFNumberFormatterPaddingPosition",
  PaddingCharacter: "kCFNumberFormatterPaddingCharacter",
  DefaultFormat: "kCFNumberFormatterDefaultFormat",
  Multiplier: "kCFNumberFormatterMultiplier",
  PositivePrefix: "kCFNumberFormatterPositivePrefix",
  PositiveSuffix: "kCFNumberFormatterPositiveSuffix",
  NegativePrefix: "kCFNumberFormatterNegativePrefix",
  NegativeSuffix: "kCFNumberFormatterNegativeSuffix",
  PerMillSymbol: "kCFNumberFormatterPerMillSymbol",
  InternationalCurrencySymbol: "kCFNumberFormatterInternationalCurrencySymbol",
  IsLenient: "kCFNumberFormatterIsLenient",
  UseSignificantDigits: "kCFNumberFormatterUseSignificantDigits",
  MinSignificantDigits: "kCFNumberFormatterMinSignificantDigits",
  MaxSignificantDigits: "kCFNumberFormatterMaxSignificantDigits",
} as const;

/** CFCalendar identifiers, as the CFCalendarCreateWithIdentifier argument. */
export const CalendarIdentifier = {
  kCFGregorianCalendar: "gregorian",
  kCFBuddhistCalendar: "buddhist",
  kCFChineseCalendar: "chinese",
  kCFHebrewCalendar: "hebrew",
  kCFIslamicCalendar: "islamic",
  kCFIslamicCivilCalendar: "islamic-civil",
  kCFJapaneseCalendar: "japanese",
  kCFRepublicOfChinaCalendar: "roc",
  kCFPersianCalendar: "persian",
  kCFIndianCalendar: "indian",
  kCFISO8601Calendar: "iso8601",
} as const;

const LOCALE_KEYS = [
  "Identifier",
  "LanguageCode",
  "CountryCode",
  "ScriptCode",
  "VariantCode",
  "ExemplarCharacterSet",
  "CalendarIdentifier",
  "Calendar",
  "CollationIdentifier",
  "CollatorIdentifier",
  "UsesMetricSystem",
  "MeasurementSystem",
  "DecimalSeparator",
  "GroupingSeparator",
  "CurrencySymbol",
  "CurrencyCode",
] as const;
const LOCALE_DELIMITERS = [
  "kCFLocaleQuotationBeginDelimiterKey",
  "kCFLocaleQuotationEndDelimiterKey",
  "kCFLocaleAlternateQuotationBeginDelimiterKey",
  "kCFLocaleAlternateQuotationEndDelimiterKey",
] as const;
const NOTIFICATIONS = [
  "kCFLocaleCurrentLocaleDidChangeNotification",
  "kCFTimeZoneSystemTimeZoneDidChangeNotification",
] as const;

/** Every exported formatter string symbol and the text it holds. */
export function formatterSymbols(): Record<string, string> {
  const symbols: Record<string, string> = {};
  for (const value of [
    ...Object.values(DateFormatterKey),
    ...Object.values(NumberFormatterKey),
    ...LOCALE_DELIMITERS,
    ...NOTIFICATIONS,
  ])
    symbols[`_${value}`] = value;
  for (const [name, value] of Object.entries(CalendarIdentifier)) symbols[`_${name}`] = value;
  for (const key of LOCALE_KEYS) symbols[`_kCFLocale${key}`] = `kCFLocale${key}Key`;
  for (const value of Object.values(LocaleKey)) symbols[`_${value}`] = value;
  return symbols;
}
