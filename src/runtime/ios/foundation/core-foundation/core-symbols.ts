import { ErrorDetail, URL_PATH_KEY } from "../foundation-symbols";
import { CORE_SELF_NAMED, URL_RESOURCE_SUFFIXES } from "./constant-names";

/** The transform identifiers CFStringTransform accepts besides ICU transform names. */
export const TRANSFORMS = [
  "FullwidthHalfwidth",
  "HiraganaKatakana",
  "LatinArabic",
  "LatinCyrillic",
  "LatinGreek",
  "LatinHangul",
  "LatinHebrew",
  "LatinHiragana",
  "LatinKatakana",
  "LatinThai",
  "MandarinLatin",
  "StripCombiningMarks",
  "StripDiacritics",
  "ToLatin",
  "ToUnicodeName",
  "ToXMLHex",
] as const;
export type Transform = (typeof TRANSFORMS)[number];
/** Apple marks its own identifiers with a parenthesis no ICU transform name starts with. */
export const transformText = (transform: Transform): string => `)kCFStringTransform${transform}`;

const RENAMED = {
  kCFErrorDescriptionKey: ErrorDetail.Description,
  kCFErrorDomainCocoa: "NSCocoaErrorDomain",
  kCFErrorDomainMach: "NSMachErrorDomain",
  kCFErrorDomainOSStatus: "NSOSStatusErrorDomain",
  kCFErrorDomainPOSIX: "NSPOSIXErrorDomain",
  kCFErrorFilePathKey: ErrorDetail.FilePath,
  kCFErrorLocalizedDescriptionKey: "NSLocalizedDescription",
  kCFErrorLocalizedFailureReasonKey: "NSLocalizedFailureReason",
  kCFErrorLocalizedRecoverySuggestionKey: "NSLocalizedRecoverySuggestion",
  kCFErrorURLKey: ErrorDetail.URL,
  kCFErrorUnderlyingErrorKey: ErrorDetail.Underlying,
  kCFPlugInDynamicRegisterFunctionKey: "CFPlugInDynamicRegisterFunction",
  kCFPlugInDynamicRegistrationKey: "CFPlugInDynamicRegistration",
  kCFPlugInFactoriesKey: "CFPlugInFactories",
  kCFPlugInTypesKey: "CFPlugInTypes",
  kCFPlugInUnloadFunctionKey: "CFPlugInUnloadFunction",
  kCFSocketCommandKey: "Command",
  kCFSocketErrorKey: "Error",
  kCFSocketNameKey: "Name",
  kCFSocketRegisterCommand: "Register",
  kCFSocketResultKey: "Result",
  kCFSocketRetrieveCommand: "Retrieve",
  kCFSocketValueKey: "Value",
  kCFURLPathKey: URL_PATH_KEY,
} as const;
/** Exported CoreFoundation CFString symbols and the text each holds. */
export const CoreSymbols: Readonly<Record<string, string>> = Object.fromEntries(
  [
    ...CORE_SELF_NAMED.map((name) => [name, name] as const),
    ...URL_RESOURCE_SUFFIXES.map((suffix) => [`kCFURL${suffix}`, `NSURL${suffix}`] as const),
    ...TRANSFORMS.map((name) => [`kCFStringTransform${name}`, transformText(name)] as const),
    ...Object.entries(RENAMED),
  ].map(([name, text]) => [`_${name}`, text]),
);
