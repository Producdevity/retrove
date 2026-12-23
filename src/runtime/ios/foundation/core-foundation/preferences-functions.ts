import { bridge, type Bridge } from "./bridge";
import { preferenceDomainFunctions } from "./preference-domain-functions";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const DEFAULTS_CLASS = "NSUserDefaults";
const MAIN_BUNDLE = "NSBundle";
/** The string constants CFPreferences uses to name its domains; each holds its own name. */
export const PreferencesSymbol = [
  "kCFPreferencesAnyApplication",
  "kCFPreferencesCurrentApplication",
  "kCFPreferencesAnyHost",
  "kCFPreferencesCurrentHost",
  "kCFPreferencesAnyUser",
  "kCFPreferencesCurrentUser",
] as const;
const CURRENT_APPLICATION = "kCFPreferencesCurrentApplication";
const ANY_APPLICATION = "kCFPreferencesAnyApplication";
/** The domain in which NSUserDefaults keeps what every application shares. */
const GLOBAL_DOMAIN = "NSGlobalDomain";
const CURRENT_USER = "kCFPreferencesCurrentUser";
const ANY_HOST = "kCFPreferencesAnyHost";
const CURRENT_HOST = "kCFPreferencesCurrentHost";
const FOUND = 1;

/** Finds the defaults an application argument names. */
function preferenceTargets(host: CoreFoundationHost) {
  const tools = bridge(host);
  const defaults = async (): Promise<number> =>
    tools.pointer(await host.send(tools.cls(DEFAULTS_CLASS), "standardUserDefaults"));
  const ours = async (application: number): Promise<boolean> => {
    if (!application) return false;
    const name = host.text(application);
    if (name === CURRENT_APPLICATION) return true;
    const main = tools.pointer(await host.send(tools.cls(MAIN_BUNDLE), "mainBundle"));
    const identifier = tools.pointer(await host.send(main, "bundleIdentifier"));
    return Boolean(identifier) && host.text(identifier) === name;
  };
  /**
   * The defaults for an application argument. Another name is a file next to the app's own, which
   * is what a suite is; without `create` a suite nobody has written gives 0.
   */
  const target = async (application: number, create = false): Promise<number> => {
    if (await ours(application)) return defaults();
    if (!application || host.text(application) === ANY_APPLICATION) return 0;
    if (!create && !(await domain(application))) return 0;
    const suite = tools.pointer(await host.send(tools.cls(DEFAULTS_CLASS), "alloc"));
    return host.autorelease(
      tools.pointer(await host.send(suite, "initWithSuiteName:", [application])),
    );
  };
  /** The values kept for exactly this application, or 0 when it has none. */
  const domain = async (application: number): Promise<number> => {
    let name = application;
    if (await ours(application)) {
      const main = tools.pointer(await host.send(tools.cls(MAIN_BUNDLE), "mainBundle"));
      name = tools.pointer(await host.send(main, "bundleIdentifier"));
    } else if (application && host.text(application) === ANY_APPLICATION)
      name = host.foundation.property(GLOBAL_DOMAIN);
    return name
      ? tools.pointer(await host.send(await defaults(), "persistentDomainForName:", [name]))
      : 0;
  };
  return { defaults, target, domain };
}

/** CFPreferences, kept in NSUserDefaults; the domains of other applications are its suites. */
export function preferencesFunctions(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const { defaults, target, domain } = preferenceTargets(host);
  const hosted = (a: (index: number) => number, index: number): boolean => {
    const name = a(index) ? host.text(a(index)) : "";
    return name === ANY_HOST || name === CURRENT_HOST || !name;
  };
  const user = (a: (index: number) => number, index: number): boolean =>
    !a(index) || host.text(a(index)) === CURRENT_USER;
  const setValue = async (store: number, key: number, value: number): Promise<void> => {
    if (value) await host.send(store, "setObject:forKey:", [value, key]);
    else await host.send(store, "removeObjectForKey:", [key]);
  };
  const exists = async (store: number, key: number, flag: number): Promise<void> => {
    if (!flag) return;
    const value = tools.pointer(await host.send(store, "objectForKey:", [key]));
    host.cpu.write(flag, Uint8Array.of(value ? FOUND : 0));
  };
  return {
    ...appFunctions(tools, target, setValue, exists, host),
    ...preferenceDomainFunctions(host, {
      defaults,
      domain,
      store: (a, application, userIndex) =>
        user(a, userIndex) && hosted(a, userIndex + 1)
          ? target(application, true)
          : Promise.resolve(0),
      visible: (a, userIndex) => user(a, userIndex) && hosted(a, userIndex + 1),
      setValue,
    }),
    _CFPreferencesCopyValue: async (a) => {
      const store =
        hosted(a, Argument.Fourth) && user(a, Argument.Third)
          ? await target(a(Argument.Second))
          : 0;
      return store ? tools.copy(store, "objectForKey:", [a(0)]) : 0;
    },
    _CFPreferencesSetValue: async (a) => {
      const store =
        hosted(a, Argument.Fifth) && user(a, Argument.Fourth)
          ? await target(a(Argument.Third), true)
          : 0;
      if (store) await setValue(store, a(0), a(Argument.Second));
    },
    _CFPreferencesSynchronize: async (a) => {
      const store = await target(a(0));
      return store ? Number(Boolean(await host.send(store, "synchronize"))) : 0;
    },
    _CFPreferencesCopyKeyList: async (a) => {
      const store = hosted(a, Argument.Third) && user(a, Argument.Second) ? await target(a(0)) : 0;
      const all = store ? tools.pointer(await host.send(store, "dictionaryRepresentation")) : 0;
      return all ? tools.copy(all, "allKeys") : 0;
    },
  };
}

function appFunctions(
  tools: Bridge,
  target: (application: number, create?: boolean) => Promise<number>,
  setValue: (store: number, key: number, value: number) => Promise<void>,
  exists: (store: number, key: number, flag: number) => Promise<void>,
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const scalar =
    (selector: string): CoreFoundationFunction =>
    async (a) => {
      const store = await target(a(Argument.Second));
      if (!store) return 0;
      await exists(store, a(0), a(Argument.Third));
      return host.send(store, selector, [a(0)]);
    };
  return {
    _CFPreferencesCopyAppValue: async (a) => {
      const store = await target(a(Argument.Second));
      return store ? tools.copy(store, "objectForKey:", [a(0)]) : 0;
    },
    _CFPreferencesSetAppValue: async (a) => {
      const store = await target(a(Argument.Third), true);
      if (store) await setValue(store, a(0), a(Argument.Second));
    },
    _CFPreferencesGetAppBooleanValue: scalar("boolForKey:"),
    _CFPreferencesGetAppIntegerValue: scalar("integerForKey:"),
    _CFPreferencesAppSynchronize: async (a) => {
      const store = await target(a(0));
      return store ? Number(Boolean(await host.send(store, "synchronize"))) : 0;
    },
    _CFPreferencesAppValueIsForced: () => 0,
  };
}
