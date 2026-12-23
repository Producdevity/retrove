import { allocatorDenied } from "../core-foundation/allocator";
import { Argument } from "../core-foundation/types";
import type { ExtrasHost, Functions } from "./extras-host";
import { localeOfScriptCodes, localeOfWindowsCode, windowsCodeOfLocale } from "./locale-codes";

const { First, Second, Third } = Argument;
const HALF_SHIFT = 16;
const signedHalf = (word: number): number => (word << HALF_SHIFT) >> HALF_SHIFT;

/** CFLocale identifiers for the numbers other systems give locales. */
export function localeCodeFunctions({ cf }: ExtrasHost): Functions {
  const named = (allocator: number, name: string | undefined): number =>
    name === undefined || allocatorDenied(cf, allocator) ? 0 : cf.makeString(name);
  return {
    _CFLocaleCreateLocaleIdentifierFromWindowsLocaleCode: (a) =>
      named(a(First), localeOfWindowsCode(a(Second))),
    _CFLocaleGetWindowsLocaleCodeFromLocaleIdentifier: (a) =>
      a(First) ? windowsCodeOfLocale(cf.text(a(First))) : 0,
    _CFLocaleCreateCanonicalLocaleIdentifierFromScriptManagerCodes: (a) =>
      named(a(First), localeOfScriptCodes(signedHalf(a(Second)), signedHalf(a(Third)))),
  };
}
