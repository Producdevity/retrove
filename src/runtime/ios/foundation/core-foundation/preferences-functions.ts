import { bridge, type Bridge } from "./bridge";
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
const CURRENT_USER = "kCFPreferencesCurrentUser";
const ANY_HOST = "kCFPreferencesAnyHost";
const CURRENT_HOST = "kCFPreferencesCurrentHost";
const FOUND = 1;

/** CFPreferences for the running app's domain, kept in NSUserDefaults; other domains are not available. */
export function preferencesFunctions(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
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
  /** The defaults for an application argument, or 0 for a domain this runtime does not keep. */
  const target = async (application: number): Promise<number> =>
    (await ours(application)) ? defaults() : 0;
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
    _CFPreferencesCopyValue: async (a) => {
      const store =
        hosted(a, Argument.Fourth) && user(a, Argument.Third)
          ? await target(a(Argument.Second))
          : 0;
      return store ? tools.copy(store, "objectForKey:", [a(0)]) : 0;
    },
    _CFPreferencesSetValue: async (a) => {
      const store =
        hosted(a, Argument.Fifth) && user(a, Argument.Fourth) ? await target(a(Argument.Third)) : 0;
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
  target: (application: number) => Promise<number>,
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
      const store = await target(a(Argument.Third));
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
