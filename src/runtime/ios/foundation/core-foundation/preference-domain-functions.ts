import { bridge } from "./bridge";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

type Arguments = (index: number) => number;
const GLOBAL_DOMAIN = "NSGlobalDomain";
const { First, Second, Third, Fourth } = Argument;

export interface PreferenceDomains {
  /** The app's own NSUserDefaults. */
  defaults(): Promise<number>;
  /** The dictionary kept for exactly this application, or 0. */
  domain(application: number): Promise<number>;
  /** The NSUserDefaults to change, or 0 when the user and host arguments name another user. */
  store(a: Arguments, application: number, userIndex: number): Promise<number>;
  /** Whether the user argument and the host argument after it name this user on any host. */
  visible(a: Arguments, userIndex: number): boolean;
  setValue(store: number, key: number, value: number): Promise<void>;
}

/** The CFPreferences functions for whole domains and for the suites an app searches. */
export function preferenceDomainFunctions(
  host: CoreFoundationHost,
  domains: PreferenceDomains,
): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const suite =
    (selector: string): CoreFoundationFunction =>
    async (a) => {
      const store = await domains.store(() => 0, a(First), Second);
      if (store && a(Second)) await host.send(store, selector, [a(Second)]);
    };
  return {
    _CFPreferencesAddSuitePreferencesToApp: suite("addSuiteNamed:"),
    _CFPreferencesRemoveSuitePreferencesFromApp: suite("removeSuiteNamed:"),
    _CFPreferencesCopyApplicationList: async (a) => {
      if (!domains.visible(a, First)) return 0;
      const names = tools.pointer(
        await host.send(await domains.defaults(), "persistentDomainNames"),
      );
      return host.array(host.items(names).filter((name) => host.text(name) !== GLOBAL_DOMAIN));
    },
    _CFPreferencesCopyMultiple: async (a) => {
      const all = domains.visible(a, Third) ? await domains.domain(a(Second)) : 0;
      const result = tools.pointer(await host.send(tools.cls("NSMutableDictionary"), "dictionary"));
      const keys = !a(First) && all ? host.foundation.entries(all).map(([key]) => key) : [];
      for (const key of a(First) ? host.items(a(First)) : keys) {
        const value = all ? host.foundation.get(all, key) : 0;
        if (value) await host.send(result, "setObject:forKey:", [value, key]);
      }
      return host.retain(result);
    },
    _CFPreferencesSetMultiple: async (a) => {
      const store = await domains.store(a, a(Third), Fourth);
      if (!store) return;
      for (const [key, value] of a(First) ? host.foundation.entries(a(First)) : [])
        await domains.setValue(store, key, value);
      for (const key of a(Second) ? host.items(a(Second)) : [])
        await domains.setValue(store, key, 0);
    },
  };
}
