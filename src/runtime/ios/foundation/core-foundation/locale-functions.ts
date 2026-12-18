import { allocatorDenied } from "./allocator";
import { bridge } from "./bridge";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const LOCALE_CLASS = "NSLocale";

/** CFLocale carried out by the NSLocale it is bridged to. */
export function localeFunctions(host: CoreFoundationHost): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const locale = tools.cls(LOCALE_CLASS);
  const classCopy =
    (selector: string): CoreFoundationFunction =>
    () =>
      tools.copy(locale, selector);
  const canonical =
    (selector: string): CoreFoundationFunction =>
    (a) =>
      a(Argument.Second) ? tools.copy(locale, selector, [a(Argument.Second)]) : 0;
  return {
    _CFLocaleCopyCurrent: classCopy("currentLocale"),
    _CFLocaleGetSystem: () => host.send(locale, "systemLocale"),
    _CFLocaleCopyPreferredLanguages: classCopy("preferredLanguages"),
    _CFLocaleCopyISOCountryCodes: classCopy("ISOCountryCodes"),
    _CFLocaleCopyISOLanguageCodes: classCopy("ISOLanguageCodes"),
    _CFLocaleCopyISOCurrencyCodes: classCopy("ISOCurrencyCodes"),
    _CFLocaleCopyCommonISOCurrencyCodes: classCopy("commonISOCurrencyCodes"),
    _CFLocaleCopyAvailableLocaleIdentifiers: classCopy("availableLocaleIdentifiers"),
    _CFLocaleCopyDisplayNameForPropertyValue: (a) =>
      a(Argument.Second) && a(Argument.Third)
        ? tools.copy(a(0), "displayNameForKey:value:", [a(Argument.Second), a(Argument.Third)])
        : 0,
    _CFLocaleCreateComponentsFromLocaleIdentifier: (a) =>
      allocatorDenied(host, a(0)) || !a(Argument.Second)
        ? 0
        : tools.copy(locale, "componentsFromLocaleIdentifier:", [a(Argument.Second)]),
    _CFLocaleCreateLocaleIdentifierFromComponents: (a) =>
      allocatorDenied(host, a(0)) || !a(Argument.Second)
        ? 0
        : tools.copy(locale, "localeIdentifierFromComponents:", [a(Argument.Second)]),
    _CFLocaleGetLanguageCharacterDirection: (a) =>
      host.send(locale, "characterDirectionForLanguage:", [a(0)]),
    _CFLocaleGetLanguageLineDirection: (a) =>
      host.send(locale, "lineDirectionForLanguage:", [a(0)]),
    _CFLocaleCreate: (a) =>
      allocatorDenied(host, a(0)) || !a(Argument.Second)
        ? 0
        : tools.copy(locale, "localeWithLocaleIdentifier:", [a(Argument.Second)]),
    _CFLocaleCreateCopy: (a) => (allocatorDenied(host, a(0)) ? 0 : host.retain(a(Argument.Second))),
    _CFLocaleGetIdentifier: (a) => host.send(a(0), "localeIdentifier"),
    _CFLocaleGetValue: (a) => host.send(a(0), "objectForKey:", [a(Argument.Second)]),
    _CFLocaleCreateCanonicalLocaleIdentifierFromString: canonical(
      "canonicalLocaleIdentifierFromString:",
    ),
    _CFLocaleCreateCanonicalLanguageIdentifierFromString: canonical(
      "canonicalLanguageIdentifierFromString:",
    ),
  };
}
