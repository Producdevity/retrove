import type { ScannerHost } from "../foundation/scanner-host";
import type { ObjcCore, StandardHost } from "./core";

const LOCALE_SEPARATOR_KEY = "kCFLocaleDecimalSeparatorKey";
const DICTIONARY_SEPARATOR_KEY = "NSDecimalSeparator";
export const PLAIN_SEPARATOR = ".";

/** The decimal separator of an NSLocale, or of a dictionary with NSDecimalSeparator. */
export function decimalSeparator({
  messenger,
  registry,
  strings,
}: ObjcCore): (locale: number) => Promise<string> {
  return async (locale) => {
    const isLocale = await messenger.send(locale, "isKindOfClass:", [
      registry.names.get("NSLocale") ?? 0,
    ]);
    const key = strings.string(isLocale ? LOCALE_SEPARATOR_KEY : DICTIONARY_SEPARATOR_KEY);
    const value = await messenger.send(locale, "objectForKey:", [key]);
    return typeof value === "number" && value ? strings.text(value) : PLAIN_SEPARATOR;
  };
}

/** The autoreleased NSLocale of the user. */
export function currentLocale({ messenger, registry }: ObjcCore): () => Promise<number> {
  return async () => {
    const value = await messenger.send(registry.names.get("NSLocale") ?? 0, "currentLocale", []);
    return typeof value === "number" ? value : 0;
  };
}

export function scannerHost(core: ObjcCore, host: StandardHost): ScannerHost {
  return {
    ...host,
    read: core.memory.read,
    separator: decimalSeparator(core),
    currentLocale: currentLocale(core),
  };
}
