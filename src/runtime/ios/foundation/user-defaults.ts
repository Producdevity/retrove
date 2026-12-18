import { floatBits, floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import {
  installPreferenceAccessors,
  type AccessorHost,
  type PreferenceBinding,
} from "./preference-accessors";
import { DomainRegistry, installDomainMethods } from "./user-defaults-domains";
import {
  restoredPreference,
  storedPreference,
  type PreferenceDictionary,
  type PreferenceValue,
} from "./preference-codec";

const DEFAULTS_CLASS = "NSUserDefaults";
export const DEFAULTS_CHANGED = "NSUserDefaultsDidChangeNotification";
export interface DefaultsDomain {
  readonly defaults: UserDefaults;
  readonly storage: DefaultsStorage;
}
export interface DefaultsStorage {
  read(): unknown;
  write(values: unknown): boolean;
}
export interface DefaultsHost extends AccessorHost {
  readonly identifier: string;
  readonly globals: unknown;
  readonly storage: DefaultsStorage;
  /** Storage for a suite's persistent domain, which survives reloads like the app's own. */
  suiteStorage(name: string): DefaultsStorage;
  /** Posts NSUserDefaultsDidChangeNotification for the changed defaults object. */
  notify(self: number): Promise<void>;
  singleton(name: string): () => number;
  url(pointer: number): URL | undefined;
  makeURL(value: URL): number;
  fileURL(path: string): URL;
}
function preference(value: unknown): PreferenceValue {
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value instanceof Uint8Array) return value.slice();
  if (value instanceof Date && Number.isFinite(value.getTime())) return new Date(value);
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;
    return items.map(preference);
  }
  return dictionary(value);
}
function dictionary(value: unknown): PreferenceDictionary {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new TypeError("Expected a preferences dictionary.");
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, preference(item)]));
}
export class UserDefaults {
  readonly #application = new Map<string, PreferenceValue>();
  readonly #registration = new Map<string, PreferenceValue>();
  readonly #volatile = new Map<string, PreferenceDictionary>();
  readonly #suites = new Map<string, UserDefaults>();
  readonly #global: PreferenceDictionary;
  constructor(saved: unknown = {}, globals: unknown = {}) {
    this.#global = dictionary(globals);
    this.reload(saved);
  }
  /** Replaces the persistent domain with saved values, or with nothing when they are invalid. */
  reload(saved: unknown): void {
    this.#application.clear();
    try {
      for (const [key, value] of Object.entries(dictionary(restoredPreference(saved))))
        this.#application.set(key, value);
    } catch {
      this.#application.clear();
    }
  }
  /** Replaces the persistent domain; nothing changes when the values are not a property list. */
  replace(values: unknown): void {
    const next = dictionary(values);
    this.#application.clear();
    for (const [key, value] of Object.entries(next)) this.#application.set(key, value);
  }
  register(values: unknown): void {
    for (const [key, value] of Object.entries(dictionary(values)))
      this.#registration.set(key, value);
  }
  own(key: string): PreferenceValue | undefined {
    return this.#application.get(key);
  }
  /** Lookup order: persistent, added suites, global, other volatile domains, registration. */
  get(key: string): PreferenceValue | undefined {
    const own = this.#application.get(key);
    if (own !== undefined) return own;
    for (const suite of this.#suites.values()) {
      const value = suite.own(key);
      if (value !== undefined) return value;
    }
    return (
      (Object.hasOwn(this.#global, key) ? this.#global[key] : undefined) ??
      this.volatileValue(key) ??
      this.#registration.get(key)
    );
  }
  private volatileValue(key: string): PreferenceValue | undefined {
    for (const domain of this.#volatile.values())
      if (Object.hasOwn(domain, key)) return domain[key];
    return undefined;
  }
  set(key: string, value: unknown): void {
    if (value === undefined || value === null) this.#application.delete(key);
    else this.#application.set(key, preference(value));
  }
  addSuite(name: string, suite: UserDefaults): void {
    this.#suites.set(name, suite);
  }
  removeSuite(name: string): void {
    this.#suites.delete(name);
  }
  setVolatile(name: string, values: unknown): void {
    this.#volatile.set(name, dictionary(values));
  }
  volatile(name: string): PreferenceDictionary | undefined {
    return this.#volatile.get(name);
  }
  removeVolatile(name: string): void {
    this.#volatile.delete(name);
  }
  volatileNames(): string[] {
    return [...this.#volatile.keys()];
  }
  persistent(): PreferenceDictionary {
    return Object.fromEntries(this.#application);
  }
  /** The persistent domain as JSON-safe values for storage. */
  stored(): unknown {
    return storedPreference(this.persistent());
  }
  global(): PreferenceDictionary {
    return this.#global;
  }
  representation(): PreferenceDictionary {
    return { ...Object.fromEntries(this.#registration), ...this.#global, ...this.persistent() };
  }
}

export function installUserDefaults(host: DefaultsHost): void {
  host.hostClass(DEFAULTS_CLASS, "NSObject");
  const main: DefaultsDomain = {
    defaults: new UserDefaults(host.storage.read(), host.globals),
    storage: host.storage,
  };
  const instances = new Map<number, DefaultsDomain>();
  const domainOf = (self: number) => instances.get(self) ?? main;
  const binding = (self: number): PreferenceBinding => {
    const { defaults, storage } = domainOf(self);
    return {
      store: defaults,
      sync: () => Number(storage.write(defaults.stored())),
      changed: (target) => host.notify(target),
    };
  };
  const access = installPreferenceAccessors(host, DEFAULTS_CLASS, binding);
  host.method(DEFAULTS_CLASS, true, "standardUserDefaults", host.singleton(DEFAULTS_CLASS));
  host.method(DEFAULTS_CLASS, true, "resetStandardUserDefaults", () => {
    main.storage.write(main.defaults.stored());
    main.defaults.reload(main.storage.read());
  });
  host.method(DEFAULTS_CLASS, false, "registerDefaults:", (self, args) =>
    domainOf(self).defaults.register(host.plist(args(Argument.First))),
  );
  host.method(
    DEFAULTS_CLASS,
    false,
    "integerForKey:",
    (self, args) => Number(access.value(self, args(Argument.First))) | 0,
  );
  host.method(DEFAULTS_CLASS, false, "floatForKey:", (self, args) =>
    floatBits(Number(access.value(self, args(Argument.First))) || 0),
  );
  host.method(DEFAULTS_CLASS, false, "setInteger:forKey:", (self, args) =>
    access.set(self, args(Argument.Second), args(Argument.First) | 0),
  );
  host.method(DEFAULTS_CLASS, false, "setFloat:forKey:", (self, args) =>
    access.set(self, args(Argument.Second), floatFromBits(args(Argument.First))),
  );
  installDomainMethods(host, {
    registry: new DomainRegistry(host, main),
    main,
    domainOf,
    bind: (self, domain) => {
      instances.set(self, domain);
      return self;
    },
    access,
  });
}
