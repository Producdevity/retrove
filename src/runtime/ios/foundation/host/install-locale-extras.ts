import { Argument } from "../../objc/host";
import {
  availableLocaleIdentifiers,
  canonicalLocaleIdentifier,
  commonCurrencyCodes,
  canonicalTag,
  characterDirection,
  displayName,
  isoCountryCodes,
  isoCurrencyCodes,
  isoLanguageCodes,
  lineDirection,
  usesMetricSystem,
} from "../locale-data";
import { LocaleKey, localeComponent, localeKeywords } from "../locale-components";
import { quotationMark } from "../quotation-marks";
import { languageTag } from "../calendar/symbols";
import type { Locales } from "./install-json-locale";
import type { FoundationContext } from "./types";

const LOCALE = "NSLocale";
const COMPONENT_KEYS = [
  LocaleKey.LanguageCode,
  LocaleKey.ScriptCode,
  LocaleKey.CountryCode,
  LocaleKey.VariantCode,
] as const;
const DISPLAY_TYPES: Readonly<Record<string, "language" | "region" | "script" | "currency">> = {
  [LocaleKey.Identifier]: "language",
  [LocaleKey.LanguageCode]: "language",
  [LocaleKey.CountryCode]: "region",
  [LocaleKey.ScriptCode]: "script",
  [LocaleKey.CurrencyCode]: "currency",
};

export function installLocaleExtras(ctx: FoundationContext, locales: Locales): void {
  const { method, h, text } = ctx;
  const strings = (values: readonly string[]) => () => h.property([...values]);
  method(LOCALE, true, "ISOCountryCodes", strings(isoCountryCodes()));
  method(LOCALE, true, "ISOLanguageCodes", strings(isoLanguageCodes()));
  method(LOCALE, true, "ISOCurrencyCodes", strings(isoCurrencyCodes()));
  method(LOCALE, true, "commonISOCurrencyCodes", strings(commonCurrencyCodes()));
  method(LOCALE, true, "availableLocaleIdentifiers", strings(availableLocaleIdentifiers()));
  method(LOCALE, true, "canonicalLocaleIdentifierFromString:", (_self, args) =>
    args(0) ? ctx.string(canonicalLocaleIdentifier(text(args(0)))) : 0,
  );
  method(LOCALE, true, "canonicalLanguageIdentifierFromString:", (_self, args) =>
    args(0) ? ctx.string(canonicalTag(text(args(0)))) : 0,
  );
  method(LOCALE, true, "characterDirectionForLanguage:", (_self, args) =>
    characterDirection(args(0) ? text(args(0)) : ""),
  );
  method(LOCALE, true, "lineDirectionForLanguage:", (_self, args) =>
    lineDirection(args(0) ? text(args(0)) : ""),
  );
  method(LOCALE, true, "componentsFromLocaleIdentifier:", (_self, args) => {
    const identifier = args(0) ? text(args(0)) : "";
    const fields: Record<string, string> = {};
    for (const key of COMPONENT_KEYS) {
      const value = localeComponent(identifier, key);
      if (value !== undefined) fields[key] = value;
    }
    return h.property({ ...fields, ...Object.fromEntries(localeKeywords(identifier)) });
  });
  method(LOCALE, true, "localeIdentifierFromComponents:", (_self, args) => {
    const fields = args(0) ? h.unbox(args(0)) : undefined;
    if (!fields || typeof fields !== "object") return 0;
    const record: Record<string, unknown> = Object.fromEntries(Object.entries(fields));
    const parts = COMPONENT_KEYS.map((key) => record[key]).filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    );
    const names: readonly string[] = COMPONENT_KEYS;
    const keywords = Object.entries(record)
      .filter(([key, value]) => !names.includes(key) && typeof value === "string")
      .map(([key, value]) => `${key}=${String(value)}`)
      .sort();
    return ctx.string(parts.join("_") + (keywords.length ? `@${keywords.join(";")}` : ""));
  });
  method(LOCALE, false, "displayNameForKey:value:", (self, args) => {
    const type = DISPLAY_TYPES[text(args(Argument.First))];
    const value = args(Argument.Second) ? text(args(Argument.Second)) : "";
    const name =
      type && value ? displayName(languageTag(locales.identifier(self)), type, value) : undefined;
    return name === undefined ? 0 : ctx.string(name);
  });
  method(LOCALE, false, "objectForKey:", (self, args) => {
    const identifier = locales.identifier(self);
    const key = args(0) ? text(args(0)) : "";
    if (key === LocaleKey.UsesMetricSystem)
      return h.number(usesMetricSystem(localeComponent(identifier, LocaleKey.CountryCode)));
    if (key === LocaleKey.ExemplarCharacterSet)
      throw new Error("NSLocaleExemplarCharacterSet is not implemented.");
    const value =
      key === LocaleKey.Calendar
        ? localeComponent(identifier, LocaleKey.CalendarIdentifier)
        : (localeComponent(identifier, key) ?? quotationMark(languageTag(identifier), key));
    if (value === undefined) return 0;
    if (key !== LocaleKey.Calendar) return ctx.string(value);
    return ctx.send(h.classPointer("NSCalendar"), "calendarWithIdentifier:", [ctx.string(value)]);
  });
}
