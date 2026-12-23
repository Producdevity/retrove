import { bridge } from "./bridge";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const BUNDLE_CLASS = "NSBundle";
const PACKAGE_TYPE_KEY = "CFBundlePackageType";
const SIGNATURE_KEY = "CFBundleSignature";
const DEFAULT_PACKAGE_TYPE = "APPL";
const DEFAULT_SIGNATURE = "????";
const FOUR_CHARACTERS = 4;
const BYTE_SHIFT = 8;
const BYTE_MASK = 0xff;
const FOLDERS: readonly (readonly [string, string])[] = [
  ["_CFBundleCopyPrivateFrameworksURL", "privateFrameworksURL"],
  ["_CFBundleCopySharedFrameworksURL", "sharedFrameworksURL"],
  ["_CFBundleCopySharedSupportURL", "sharedSupportURL"],
  ["_CFBundleCopyBuiltInPlugInsURL", "builtInPlugInsURL"],
  ["_CFBundleCopySupportFilesDirectoryURL", "bundleURL"],
  ["_CFBundleCopyExecutableArchitectures", "executableArchitectures"],
];

/** Four-character code of a string, as the big-endian UInt32 CFBundleGetPackageInfo reports. */
function fourCharacterCode(value: string): number {
  let code = 0;
  for (let index = 0; index < FOUR_CHARACTERS; index++)
    code = ((code << BYTE_SHIFT) | (value.charCodeAt(index) & BYTE_MASK)) >>> 0;
  return code;
}

/** CFBundle resource listings, localizations and package queries carried out by NSBundle. */
export function bundleExtraFunctions(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const bundle = tools.cls(BUNDLE_CLASS);
  const { First, Second, Third, Fourth, Fifth } = Argument;
  const infoText = async (self: number, key: string, fallback: string): Promise<string> => {
    const value = tools.pointer(
      await host.send(self, "objectForInfoDictionaryKey:", [host.makeString(key)]),
    );
    return value && host.isKind(value, "NSString") ? host.text(value) : fallback;
  };
  const packageInfo = async (self: number, type: number, signature: number): Promise<void> => {
    if (type)
      host.write(
        type,
        fourCharacterCode(await infoText(self, PACKAGE_TYPE_KEY, DEFAULT_PACKAGE_TYPE)),
      );
    if (signature)
      host.write(
        signature,
        fourCharacterCode(await infoText(self, SIGNATURE_KEY, DEFAULT_SIGNATURE)),
      );
  };
  const folders = Object.fromEntries(
    FOLDERS.map(([name, selector]): [string, CoreFoundationFunction] => [
      name,
      (a) => tools.copy(a(First), selector),
    ]),
  );
  /** A bundle for a URL, or 0 when the URL names no bundle. */
  const bundleAt = async (url: number): Promise<number> =>
    url ? tools.pointer(await host.send(bundle, "bundleWithURL:", [url])) : 0;
  const infoForURL: CoreFoundationFunction = async (a) => {
    const found = await bundleAt(a(First));
    return found ? tools.copy(found, "infoDictionary") : 0;
  };
  return {
    ...folders,
    _CFBundleCopyResourceURLsOfType: (a) =>
      tools.copy(a(First), "URLsForResourcesWithExtension:subdirectory:", [a(Second), a(Third)]),
    _CFBundleCopyResourceURLsOfTypeInDirectory: (a) =>
      tools.copy(bundle, "URLsForResourcesWithExtension:subdirectory:inBundleWithURL:", [
        a(Second),
        a(Third),
        a(First),
      ]),
    _CFBundleCopyResourceURLForLocalization: (a) =>
      tools.copy(a(First), "URLForResource:withExtension:subdirectory:localization:", [
        a(Second),
        a(Third),
        a(Fourth),
        a(Fifth),
      ]),
    _CFBundleCopyResourceURLsOfTypeForLocalization: (a) =>
      tools.copy(a(First), "URLsForResourcesWithExtension:subdirectory:localization:", [
        a(Second),
        a(Third),
        a(Fourth),
      ]),
    _CFBundleCopyAuxiliaryExecutableURL: (a) =>
      tools.copy(a(First), "URLForAuxiliaryExecutable:", [a(Second)]),
    _CFBundleCopyInfoDictionaryForURL: infoForURL,
    _CFBundleCopyLocalizationsForPreferences: (a) =>
      tools.copy(bundle, "preferredLocalizationsFromArray:forPreferences:", [a(First), a(Second)]),
    _CFBundleCopyLocalizationsForURL: async (a) => {
      const found = await bundleAt(a(First));
      return found ? tools.copy(found, "localizations") : 0;
    },
    _CFBundleGetAllBundles: async () => tools.pointer(await host.send(bundle, "allBundles")),
    _CFBundleIsExecutableLoaded: async (a) =>
      Number(a(First) === tools.pointer(await host.send(bundle, "mainBundle"))),
    _CFBundleGetPackageInfo: (a) => packageInfo(a(First), a(Second), a(Third)),
    _CFBundleGetPackageInfoInDirectory: async (a) => {
      const found = await bundleAt(a(First));
      if (found) await packageInfo(found, a(Second), a(Third));
      return Number(found !== 0);
    },
  };
}
