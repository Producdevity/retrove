import { allocatorDenied } from "./allocator";
import { bridge } from "./bridge";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const BUNDLE_CLASS = "NSBundle";

/** CFBundle lookups carried out by the NSBundle the bundle is bridged to. */
export function bundleQueries(host: CoreFoundationHost): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const bundle = tools.cls(BUNDLE_CLASS);
  const copy =
    (selector: string): CoreFoundationFunction =>
    (a) =>
      tools.copy(a(0), selector);
  return {
    _CFBundleCopyBundleURL: copy("bundleURL"),
    _CFBundleCopyResourcesDirectoryURL: copy("resourceURL"),
    _CFBundleCopyExecutableURL: copy("executableURL"),
    _CFBundleCopyBundleLocalizations: copy("localizations"),
    _CFBundleGetDevelopmentRegion: (a) => host.send(a(0), "developmentLocalization"),
    _CFBundleGetValueForInfoDictionaryKey: (a) =>
      host.send(a(0), "objectForInfoDictionaryKey:", [a(Argument.Second)]),
    _CFBundleGetLocalInfoDictionary: (a) => host.send(a(0), "localizedInfoDictionary"),
    _CFBundleGetBundleWithIdentifier: (a) =>
      a(0) ? host.send(bundle, "bundleWithIdentifier:", [a(0)]) : 0,
    _CFBundleCreate: (a) =>
      allocatorDenied(host, a(0)) || !a(Argument.Second)
        ? 0
        : tools.copy(bundle, "bundleWithURL:", [a(Argument.Second)]),
    _CFBundleCopyResourceURL: (a) =>
      tools.copy(a(0), "URLForResource:withExtension:subdirectory:", [
        a(Argument.Second),
        a(Argument.Third),
        a(Argument.Fourth),
      ]),
    _CFBundleCopyResourceURLInDirectory: (a) =>
      tools.copy(bundle, "URLForResource:withExtension:subdirectory:inBundleWithURL:", [
        a(Argument.Second),
        a(Argument.Third),
        a(Argument.Fourth),
        a(0),
      ]),
    _CFBundleCopyLocalizedString: (a) =>
      tools.copy(a(0), "localizedStringForKey:value:table:", [
        a(Argument.Second),
        a(Argument.Third),
        a(Argument.Fourth),
      ]),
    _CFBundleCopyPreferredLocalizationsFromArray: (a) =>
      tools.copy(bundle, "preferredLocalizationsFromArray:", [a(0)]),
  };
}
